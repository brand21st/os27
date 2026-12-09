import { randomBytes } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  contestJudges,
  contestPrizes,
  contests,
  type DatabaseHandle,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import type { ContestBody, EntryBody, ModerationBody, ScoreBody } from "./contests.schemas.js";

const iso = (v: string | Date) => new Date(v).toISOString();

type DisplayStatus = "draft" | "scheduled" | "open" | "judging" | "published";

/** `Contest` in apps/web/lib/dashboard/contracts.ts. */
export interface ContestView {
  id: string;
  name: string;
  kind: "photo" | "creative";
  description: string;
  rules: string;
  status: DisplayStatus;
  entryOpensAt: string;
  entryClosesAt: string;
  judgingEndsAt: string;
  maxEntriesPerPerson: number;
  criteria: { id: string; name: string; description: string; weight: number }[];
  judges: { id: string; name: string; isYou: boolean; scored: number }[];
  prizes: { rank: number; reward: { id: string; name: string } | null; label: string }[];
  stats: { entries: number; pending: number; approved: number; rejected: number };
  fullyScored: number;
  resultsPublishedAt: string | null;
  updatedAt: string;
}

/** `ContestEntry` in apps/web/lib/dashboard/contracts.ts. */
export interface ContestEntryView {
  id: string;
  contestId: string;
  customer: { id: string; label: string } | null;
  title: string;
  caption: string;
  photoUrl: string | null;
  submittedAt: string;
  moderation: "pending" | "approved" | "rejected";
  rejectReason: string | null;
  scores: {
    judge: { id: string; name: string };
    scores: Record<string, number>;
    note: string;
    at: string;
  }[];
  total: number | null;
  rank: number | null;
}

export type ContestAction = "publish" | "close_entries";

const PHOTO_OFF =
  "Photo contests need uploads, which aren’t available yet. Run a creative (text) contest instead.";

@Injectable()
export class ContestsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /* ---------- Contests ---------- */

  async list(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({
      items: await this.views(tx, user, tenant, null),
    }));
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.view(tx, user, tenant, id));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: ContestBody) {
    this.assertKind(body);
    return this.tx(user, tenant, async (tx) => {
      await this.assertRefs(tx, tenant, body);
      const [row] = await tx
        .insert(contests)
        .values({
          organizationId: tenant.organizationId,
          ...this.columns(body),
          createdBy: user.id,
        })
        .returning({ id: contests.id });
      await this.writeJudgesAndPrizes(tx, tenant, row!.id, body);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "contest.created",
        targetType: "contest",
        targetId: row!.id,
        eventMetadata: { name: body.name, kind: body.kind },
      });
      return this.view(tx, user, tenant, row!.id);
    });
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: ContestBody,
  ) {
    this.assertKind(body);
    return this.tx(user, tenant, async (tx) => {
      const current = await this.view(tx, user, tenant, id);
      if (current.status !== "draft" && current.status !== "scheduled") {
        throw new ConflictException(
          "Entries have opened, so the contest can’t be changed any more.",
          { errorCode: "CONTEST_LOCKED" },
        );
      }
      await this.assertRefs(tx, tenant, body);
      // Keep criterion ids that still exist, so scores stay attached to them.
      await tx.update(contests).set(this.columns(body)).where(this.where(tenant, id));
      await tx.delete(contestJudges).where(eq(contestJudges.contestId, id));
      await tx.delete(contestPrizes).where(eq(contestPrizes.contestId, id));
      await this.writeJudgesAndPrizes(tx, tenant, id, body);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "contest.updated",
        targetType: "contest",
        targetId: id,
        eventMetadata: { name: body.name },
      });
      return this.view(tx, user, tenant, id);
    });
  }

  async act(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    action: ContestAction | "publish_results",
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.view(tx, user, tenant, id);
      if (action === "publish") {
        if (current.status !== "draft") throw this.statusError("It’s already published.");
        if (current.kind === "photo") {
          throw new UnprocessableEntityException(PHOTO_OFF, {
            errorCode: "PHOTO_UPLOADS_NOT_AVAILABLE",
          });
        }
        await tx
          .update(contests)
          .set({ status: "live", publishedAt: sql`now()` })
          .where(this.where(tenant, id));
      } else if (action === "close_entries") {
        if (current.status !== "open") {
          throw this.statusError("Entries can be closed only while they’re open.");
        }
        await tx
          .update(contests)
          .set({ status: "judging", entriesClosedAt: sql`now()` })
          .where(this.where(tenant, id));
      } else {
        await tx.execute(sql`select public.engage_publish_contest_results(${id}::uuid)`);
      }
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: `contest.${action}`,
        targetType: "contest",
        targetId: id,
        eventMetadata: { name: current.name },
      });
      return this.view(tx, user, tenant, id);
    });
  }

  /* ---------- Entries ---------- */

  async entries(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, async (tx) => {
      await this.view(tx, user, tenant, id);
      return { items: await this.entryViews(tx, tenant, id, null) };
    });
  }

  async moderate(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    entryId: string,
    body: ModerationBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const contest = await this.view(tx, user, tenant, id);
      await this.entry(tx, tenant, id, entryId);
      await tx.execute(
        sql`select public.engage_moderate_contest_entry(${entryId}::uuid, ${body.decision}, ${body.reason || null})`,
      );
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: body.decision === "approved" ? "contest.entry_approved" : "contest.entry_rejected",
        targetType: "contest_entry",
        targetId: entryId,
        auditMetadata: body.decision === "rejected" ? { reason: body.reason } : undefined,
        eventMetadata: { name: contest.name, contestId: id },
      });
      return this.entry(tx, tenant, id, entryId);
    });
  }

  async score(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    entryId: string,
    body: ScoreBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const contest = await this.view(tx, user, tenant, id);
      const before = await this.entry(tx, tenant, id, entryId);
      const rescore = before.scores.some((s) => s.judge.id === user.id);
      await tx.execute(
        sql`select public.engage_score_contest_entry(${entryId}::uuid, ${JSON.stringify(body.scores)}::jsonb, ${body.note})`,
      );
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: rescore ? "contest.score_changed" : "contest.scored",
        targetType: "contest_entry",
        targetId: entryId,
        eventMetadata: { name: contest.name, contestId: id },
      });
      return this.entry(tx, tenant, id, entryId);
    });
  }

  /* ---------- Players ---------- */

  async mine(user: AuthUser, orgId: string) {
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<{ c: unknown[] }>(
        sql`select public.engage_my_contests(${orgId}::uuid) as c`,
      );
      return { items: r.rows[0]!.c };
    });
  }

  async enter(user: AuthUser, contestId: string, body: EntryBody) {
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`select public.engage_submit_contest_entry(${contestId}::uuid, ${body.title}, ${body.caption}) as id`,
      );
      return { id: r.rows[0]!.id, title: body.title, caption: body.caption, moderation: "pending" };
    });
  }

  /* ---------- Internals ---------- */

  private assertKind(body: ContestBody) {
    if (body.kind === "photo") {
      throw new UnprocessableEntityException(PHOTO_OFF, {
        errorCode: "PHOTO_UPLOADS_NOT_AVAILABLE",
      });
    }
  }

  private statusError(message: string) {
    return new ConflictException(message, { errorCode: "CONTEST_STATUS" });
  }

  private columns(body: ContestBody) {
    return {
      name: body.name,
      kind: body.kind,
      description: body.description,
      rules: body.rules,
      entryOpensAt: body.entryOpensAt,
      entryClosesAt: body.entryClosesAt,
      judgingEndsAt: body.judgingEndsAt,
      maxEntries: body.maxEntriesPerPerson,
      criteria: body.criteria.map((k) => ({
        id: k.id || `k${randomBytes(4).toString("hex")}`,
        name: k.name,
        description: k.description,
        weight: k.weight,
      })),
    };
  }

  /** Judges must be active members; prizes must link this organisation's rewards. */
  private async assertRefs(tx: Transaction, tenant: TenantAccess, body: ContestBody) {
    const org = tenant.organizationId;
    const judges = `{${body.judgeIds.join(",")}}`;
    const members = await tx.execute<{ user_id: string }>(sql`
      select m.user_id from public.org_members m
      where m.organization_id = ${org}::uuid and m.status = 'active'
        and m.user_id = any (${judges}::uuid[])`);
    if (members.rows.length !== body.judgeIds.length) {
      throw new UnprocessableEntityException(
        "A judge isn’t an active member of this organisation.",
        { errorCode: "UNKNOWN_JUDGE" },
      );
    }
    const rewardIds = [...new Set(body.prizes.map((p) => p.rewardId).filter(Boolean))];
    if (rewardIds.length > 0) {
      const list = `{${rewardIds.join(",")}}`;
      const found = await tx.execute<{ id: string }>(sql`
        select r.id from public.rewards r
        where r.organization_id = ${org}::uuid and r.id = any (${list}::uuid[])`);
      if (found.rows.length !== rewardIds.length) {
        throw new UnprocessableEntityException("A prize’s reward no longer exists.", {
          errorCode: "UNKNOWN_REWARD",
        });
      }
    }
  }

  private async writeJudgesAndPrizes(
    tx: Transaction,
    tenant: TenantAccess,
    contestId: string,
    body: ContestBody,
  ) {
    const organizationId = tenant.organizationId;
    await tx
      .insert(contestJudges)
      .values(body.judgeIds.map((userId) => ({ organizationId, contestId, userId })));
    await tx.insert(contestPrizes).values(
      body.prizes.map((p, i) => ({
        organizationId,
        contestId,
        rank: i + 1,
        rewardId: p.rewardId || null,
        label: p.label,
      })),
    );
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(contests.organizationId, tenant.organizationId), eq(contests.id, id));
  }

  private async view(tx: Transaction, user: AuthUser, tenant: TenantAccess, id: string) {
    const [v] = await this.views(tx, user, tenant, id);
    if (!v) throw new NotFoundException("Contest not found.");
    return v;
  }

  private async views(
    tx: Transaction,
    user: AuthUser,
    tenant: TenantAccess,
    id: string | null,
  ): Promise<ContestView[]> {
    const org = tenant.organizationId;
    const rows = await tx
      .select({
        c: contests,
        status: sql<DisplayStatus>`public.engage_contest_display_status(${contests})`,
      })
      .from(contests)
      .where(id ? this.where(tenant, id) : eq(contests.organizationId, org))
      .orderBy(desc(contests.createdAt));
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.c.id);
    const list = `{${ids.join(",")}}`;

    const judges = await tx
      .select()
      .from(contestJudges)
      .where(inArray(contestJudges.contestId, ids));
    const names = await this.userNames(
      tx,
      org,
      judges.map((j) => j.userId),
    );
    const prizes = await tx.execute<{
      contest_id: string;
      rank: number;
      reward_id: string | null;
      reward_name: string | null;
      label: string;
    }>(sql`
      select p.contest_id, p.rank, p.reward_id, r.name as reward_name, p.label
      from public.contest_prizes p
      left join public.rewards r on r.organization_id = p.organization_id and r.id = p.reward_id
      where p.contest_id = any (${list}::uuid[])
      order by p.rank`);
    const stats = await tx.execute<{
      contest_id: string;
      entries: number;
      pending: number;
      approved: number;
      rejected: number;
      fully_scored: number;
    }>(sql`
      with judged as (
        select e.id, e.contest_id, e.moderation,
          (select count(*) from public.contest_scores s
           join public.contest_judges j on j.contest_id = s.contest_id and j.user_id = s.judge_id
           where s.entry_id = e.id) as scored,
          (select count(*) from public.contest_judges j where j.contest_id = e.contest_id) as judges
        from public.contest_entries e
        where e.contest_id = any (${list}::uuid[])
      )
      select contest_id,
        count(*)::int as entries,
        count(*) filter (where moderation = 'pending')::int as pending,
        count(*) filter (where moderation = 'approved')::int as approved,
        count(*) filter (where moderation = 'rejected')::int as rejected,
        count(*) filter (where moderation = 'approved' and judges > 0 and scored >= judges)::int
          as fully_scored
      from judged group by contest_id`);
    const scored = await tx.execute<{ contest_id: string; judge_id: string; n: number }>(sql`
      select s.contest_id, s.judge_id, count(*)::int as n
      from public.contest_scores s
      join public.contest_entries e on e.id = s.entry_id and e.moderation = 'approved'
      where s.contest_id = any (${list}::uuid[])
      group by s.contest_id, s.judge_id`);

    const statsBy = new Map(stats.rows.map((s) => [s.contest_id, s]));
    const scoredBy = new Map(scored.rows.map((s) => [`${s.contest_id}:${s.judge_id}`, s.n]));
    return rows.map(({ c, status }) => {
      const s = statsBy.get(c.id);
      return {
        id: c.id,
        name: c.name,
        kind: c.kind,
        description: c.description,
        rules: c.rules,
        status,
        entryOpensAt: c.entryOpensAt,
        entryClosesAt: c.entryClosesAt,
        judgingEndsAt: c.judgingEndsAt,
        maxEntriesPerPerson: c.maxEntries,
        criteria: c.criteria,
        judges: judges
          .filter((j) => j.contestId === c.id)
          .map((j) => ({
            id: j.userId,
            name: names.get(j.userId) ?? "Former member",
            isYou: j.userId === user.id,
            scored: scoredBy.get(`${c.id}:${j.userId}`) ?? 0,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        prizes: prizes.rows
          .filter((p) => p.contest_id === c.id)
          .map((p) => ({
            rank: p.rank,
            reward: p.reward_id ? { id: p.reward_id, name: p.reward_name ?? "" } : null,
            label: p.label,
          })),
        stats: {
          entries: s?.entries ?? 0,
          pending: s?.pending ?? 0,
          approved: s?.approved ?? 0,
          rejected: s?.rejected ?? 0,
        },
        fullyScored: s?.fully_scored ?? 0,
        resultsPublishedAt: c.resultsPublishedAt ? iso(c.resultsPublishedAt) : null,
        updatedAt: iso(c.updatedAt),
      };
    });
  }

  private async entry(tx: Transaction, tenant: TenantAccess, contestId: string, entryId: string) {
    const [e] = await this.entryViews(tx, tenant, contestId, entryId);
    if (!e) throw new NotFoundException("Entry not found.");
    return e;
  }

  /** Entrants' names only for staff with customers.read; judges see entries anonymously. */
  private async entryViews(
    tx: Transaction,
    tenant: TenantAccess,
    contestId: string,
    entryId: string | null,
  ): Promise<ContestEntryView[]> {
    const org = tenant.organizationId;
    const withCustomers = tenant.permissions.has("customers.read");
    const rows = await tx.execute<{
      id: string;
      customer_id: string;
      label: string | null;
      title: string;
      caption: string;
      submitted_at: string;
      moderation: ContestEntryView["moderation"];
      reject_reason: string | null;
      total: string | null;
      rank: number | null;
    }>(sql`
      select e.id, e.customer_id,
        case when ${withCustomers} then public.engage_customer_label(e.organization_id, e.customer_id) end
          as label,
        e.title, e.caption, e.submitted_at, e.moderation, e.reject_reason, t.total, t.rank
      from public.contest_entries e
      left join public.engage_contest_results(${contestId}::uuid) t on t.entry_id = e.id
      where e.organization_id = ${org}::uuid and e.contest_id = ${contestId}::uuid
        ${entryId ? sql`and e.id = ${entryId}::uuid` : sql``}
      order by t.rank nulls last, e.submitted_at`);
    if (rows.rows.length === 0) return [];
    const scores = await tx.execute<{
      entry_id: string;
      judge_id: string;
      scores: Record<string, number>;
      note: string;
      scored_at: string;
    }>(sql`
      select s.entry_id, s.judge_id, s.scores, s.note, s.scored_at
      from public.contest_scores s
      where s.contest_id = ${contestId}::uuid
        ${entryId ? sql`and s.entry_id = ${entryId}::uuid` : sql``}
      order by s.scored_at`);
    const names = await this.userNames(
      tx,
      org,
      scores.rows.map((s) => s.judge_id),
    );
    return rows.rows.map((e) => ({
      id: e.id,
      contestId,
      customer: withCustomers ? { id: e.customer_id, label: e.label ?? "Player" } : null,
      title: e.title,
      caption: e.caption,
      photoUrl: null,
      submittedAt: iso(e.submitted_at),
      moderation: e.moderation,
      rejectReason: e.reject_reason,
      scores: scores.rows
        .filter((s) => s.entry_id === e.id)
        .map((s) => ({
          judge: { id: s.judge_id, name: names.get(s.judge_id) ?? "Former member" },
          scores: s.scores,
          note: s.note,
          at: iso(s.scored_at),
        })),
      total: e.total === null ? null : Number(e.total),
      rank: e.rank,
    }));
  }

  private async userNames(tx: Transaction, org: string, ids: string[]) {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return new Map<string, string>();
    const r = await tx.execute<{ user_id: string; name: string }>(
      sql`select * from public.engage_org_user_names(${org}::uuid, ${`{${wanted.join(",")}}`}::uuid[])`,
    );
    return new Map(r.rows.map((x) => [x.user_id, x.name]));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}
