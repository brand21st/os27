import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  type DatabaseHandle,
  leaderboardPrizes,
  leaderboards,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, eq, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import type { LeaderboardBody } from "./leaderboards.schemas.js";

const iso = (v: string | Date) => new Date(v).toISOString();

type Status = "draft" | "live" | "closed";

/** `Leaderboard` in apps/web/lib/dashboard/contracts.ts. */
export interface LeaderboardView {
  id: string;
  name: string;
  description: string;
  status: Status;
  source: { kind: "loyalty" };
  period: "all_time" | "this_month" | "this_week" | "custom";
  startsAt: string | null;
  endsAt: string | null;
  size: number;
  visibility: "public" | "participants" | "staff";
  display: "nickname" | "anonymous";
  prizes: { fromRank: number; toRank: number; reward: { id: string; name: string } }[];
  stats: { players: number | null };
  closedAt: string | null;
  updatedAt: string;
}

/** `LeaderboardStandings` in apps/web/lib/dashboard/contracts.ts. */
export interface StandingsView {
  asOf: string;
  scoreLabel: string;
  rows: {
    rank: number;
    player: string;
    customer: { id: string; label: string } | null;
    score: number;
    detail: string;
    prize: { id: string; name: string } | null;
  }[];
}

type BoardRow = {
  id: string;
  name: string;
  description: string;
  status: Status;
  period: LeaderboardView["period"];
  starts_at: string | null;
  ends_at: string | null;
  size: number;
  visibility: LeaderboardView["visibility"];
  display: LeaderboardView["display"];
  closed_at: string | null;
  updated_at: string;
  players: number | null;
  prizes: LeaderboardView["prizes"];
};

@Injectable()
export class LeaderboardsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.views(tx, tenant, null) }));
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant, id));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: LeaderboardBody) {
    assertSource(body);
    return this.tx(user, tenant, async (tx) => {
      await this.assertRewards(tx, tenant, body);
      const [row] = await tx
        .insert(leaderboards)
        .values({
          organizationId: tenant.organizationId,
          ...columns(body),
          createdBy: user.id,
        })
        .returning({ id: leaderboards.id });
      const id = row!.id;
      await this.replacePrizes(tx, tenant, id, body);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "leaderboard.created",
        targetType: "leaderboard",
        targetId: id,
        eventMetadata: { name: body.name, source: body.source, period: body.period },
      });
      return this.view(tx, tenant, id);
    });
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: LeaderboardBody,
  ) {
    assertSource(body);
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      if (current.status === "closed") {
        throw new ConflictException("This leaderboard is closed.", {
          errorCode: "LEADERBOARD_CLOSED",
        });
      }
      // What a live board ranks can't change, or players would see the order jump.
      if (
        current.status === "live" &&
        (current.period !== body.period ||
          current.startsAt !== body.startsAt ||
          current.endsAt !== body.endsAt)
      ) {
        throw new ConflictException(
          "This board is live, so what it ranks and its dates can't change. Close it and create a new one.",
          { errorCode: "LEADERBOARD_LOCKED" },
        );
      }
      await this.assertRewards(tx, tenant, body);
      await tx.update(leaderboards).set(columns(body)).where(this.where(tenant, id));
      await this.replacePrizes(tx, tenant, id, body);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "leaderboard.updated",
        targetType: "leaderboard",
        targetId: id,
        eventMetadata: { name: body.name },
      });
      return this.view(tx, tenant, id);
    });
  }

  async publish(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      if (current.status !== "draft") {
        throw new ConflictException("Only a draft can be published.", {
          errorCode: "LEADERBOARD_NOT_DRAFT",
        });
      }
      await tx
        .update(leaderboards)
        .set({ status: "live", publishedAt: new Date() })
        .where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "leaderboard.published",
        targetType: "leaderboard",
        targetId: id,
        eventMetadata: { name: current.name },
      });
      return this.view(tx, tenant, id);
    });
  }

  /** Freezes the standings and prize winners in the same transaction as the close. */
  async close(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      await tx.execute(sql`select public.engage_close_leaderboard(${id}::uuid)`);
      const view = await this.view(tx, tenant, id);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "leaderboard.closed",
        targetType: "leaderboard",
        targetId: id,
        eventMetadata: { name: current.name, players: view.stats.players },
      });
      return view;
    });
  }

  async remove(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      await this.lock(tx, tenant, id);
      const view = await this.view(tx, tenant, id);
      if (view.status !== "draft") {
        throw new ConflictException("Only a draft can be deleted.", {
          errorCode: "LEADERBOARD_NOT_DRAFT",
        });
      }
      await tx.delete(leaderboards).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "leaderboard.deleted",
        targetType: "leaderboard",
        targetId: id,
        eventMetadata: { name: view.name },
      });
      return view;
    });
  }

  async standings(user: AuthUser, tenant: TenantAccess, id: string): Promise<StandingsView> {
    const withCustomers = tenant.permissions.has("customers.read");
    return this.tx(user, tenant, async (tx) => {
      const board = await this.view(tx, tenant, id);
      const r = await tx.execute<{
        rank: number;
        customer_id: string | null;
        player: string;
        score: number;
        detail: string;
        prize_id: string | null;
        prize_name: string | null;
        customer_label: string | null;
      }>(sql`
        select s.rank, s.customer_id, s.player, s.score, s.detail,
               rw.id as prize_id, rw.name as prize_name,
               case when ${withCustomers}::boolean and s.customer_id is not null
                    then public.engage_customer_label(${tenant.organizationId}::uuid, s.customer_id)
               end as customer_label
        from public.engage_leaderboard_standings(${id}::uuid) s
        left join public.rewards rw
          on rw.organization_id = ${tenant.organizationId}::uuid and rw.id = s.prize_reward_id
        order by s.rank`);
      return {
        asOf: board.closedAt ?? new Date().toISOString(),
        scoreLabel: "Points earned",
        rows: r.rows.map((s) => ({
          rank: s.rank,
          player: s.player,
          customer:
            withCustomers && s.customer_id
              ? { id: s.customer_id, label: s.customer_label ?? s.player }
              : null,
          score: s.score,
          detail: s.detail,
          prize: s.prize_id ? { id: s.prize_id, name: s.prize_name ?? "" } : null,
        })),
      };
    });
  }

  /* ---------- Helpers ---------- */

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(leaderboards.organizationId, tenant.organizationId), eq(leaderboards.id, id));
  }

  /**
   * Reads the board and, unless it's closed, locks it. Row-level security only lets the API
   * update boards that aren't closed, so `FOR UPDATE` would skip a closed one and make it look
   * missing; callers turn a closed board into the right 409 instead.
   */
  private async lock(tx: Transaction, tenant: TenantAccess, id: string) {
    const columns = {
      status: leaderboards.status,
      name: leaderboards.name,
      period: leaderboards.period,
      startsAt: leaderboards.startsAt,
      endsAt: leaderboards.endsAt,
    };
    const [row] = await tx.select(columns).from(leaderboards).where(this.where(tenant, id));
    if (!row) throw new NotFoundException("Leaderboard not found.");
    if (row.status === "closed") return row;
    const [locked] = await tx
      .select(columns)
      .from(leaderboards)
      .where(this.where(tenant, id))
      .for("update");
    // Closed by someone else between the two reads.
    return locked ?? { ...row, status: "closed" as const };
  }

  private async assertRewards(tx: Transaction, tenant: TenantAccess, body: LeaderboardBody) {
    const ids = [...new Set(body.prizes.map((p) => p.rewardId))];
    if (!ids.length) return;
    const found = await tx.execute<{ id: string }>(sql`
      select r.id from public.rewards r
      where r.organization_id = ${tenant.organizationId}::uuid and r.status <> 'archived'
        and r.id in (${sql.join(
          ids.map((i) => sql`${i}::uuid`),
          sql`, `,
        )})`);
    if (found.rows.length !== ids.length) {
      throw new UnprocessableEntityException("One of the prize rewards no longer exists.", {
        errorCode: "UNKNOWN_REWARD",
      });
    }
  }

  private async replacePrizes(
    tx: Transaction,
    tenant: TenantAccess,
    id: string,
    body: LeaderboardBody,
  ) {
    const org = tenant.organizationId;
    await tx
      .delete(leaderboardPrizes)
      .where(
        and(eq(leaderboardPrizes.organizationId, org), eq(leaderboardPrizes.leaderboardId, id)),
      );
    if (body.prizes.length) {
      await tx.insert(leaderboardPrizes).values(
        body.prizes.map((p) => ({
          organizationId: org,
          leaderboardId: id,
          fromRank: p.fromRank,
          toRank: p.toRank,
          rewardId: p.rewardId,
        })),
      );
    }
  }

  private async view(tx: Transaction, tenant: TenantAccess, id: string) {
    const [v] = await this.views(tx, tenant, id);
    if (!v) throw new NotFoundException("Leaderboard not found.");
    return v;
  }

  private async views(
    tx: Transaction,
    tenant: TenantAccess,
    id: string | null,
  ): Promise<LeaderboardView[]> {
    const r = await tx.execute<BoardRow>(sql`
      select b.id, b.name, b.description, b.status, b.period,
             to_char(b.starts_at, 'YYYY-MM-DD') as starts_at,
             to_char(b.ends_at, 'YYYY-MM-DD') as ends_at,
             b.size, b.visibility, b.display, b.closed_at, b.updated_at,
             public.engage_leaderboard_players(b.id) as players,
             coalesce((
               select jsonb_agg(jsonb_build_object(
                        'fromRank', p.from_rank, 'toRank', p.to_rank,
                        'reward', jsonb_build_object('id', rw.id, 'name', rw.name))
                      order by p.from_rank)
               from public.leaderboard_prizes p
               join public.rewards rw on rw.organization_id = p.organization_id and rw.id = p.reward_id
               where p.leaderboard_id = b.id
             ), '[]'::jsonb) as prizes
      from public.leaderboards b
      where b.organization_id = ${tenant.organizationId}::uuid
        ${id ? sql`and b.id = ${id}::uuid` : sql``}
      order by case b.status when 'live' then 0 when 'draft' then 1 else 2 end,
               b.updated_at desc, b.id`);
    return r.rows.map((b) => ({
      id: b.id,
      name: b.name,
      description: b.description,
      status: b.status,
      source: { kind: "loyalty" as const },
      period: b.period,
      startsAt: b.starts_at,
      endsAt: b.ends_at,
      size: b.size,
      visibility: b.visibility,
      display: b.display,
      prizes: b.prizes,
      stats: { players: b.status === "draft" ? null : b.players },
      closedAt: b.closed_at ? iso(b.closed_at) : null,
      updatedAt: iso(b.updated_at),
    }));
  }
}

function assertSource(body: LeaderboardBody) {
  if (body.source !== "loyalty") {
    throw new UnprocessableEntityException(
      body.source === "hunt"
        ? "Treasure-hunt leaderboards are available once treasure hunts are live."
        : "Challenge leaderboards are available once challenges are live.",
      { errorCode: "SOURCE_NOT_AVAILABLE" },
    );
  }
}

function columns(b: LeaderboardBody) {
  return {
    name: b.name,
    description: b.description,
    period: b.period,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    size: b.size,
    visibility: b.visibility,
    display: b.display,
  };
}
