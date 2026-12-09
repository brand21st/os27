import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  challengeBusinesses,
  challenges,
  type DatabaseHandle,
  type StoredChallengeGoal,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import type { ChallengeBody } from "./challenges.schemas.js";

const iso = (v: string | Date) => new Date(v).toISOString();

type Stored = "draft" | "live" | "paused" | "ended";
export type ChallengeStatus = "draft" | "scheduled" | "active" | "paused" | "ended";
export type ChallengeAction = "activate" | "pause" | "resume" | "end";

type Goal =
  | {
      kind: "quiz";
      questions: { id: string; prompt: string; options: string[]; correct: number }[];
      passMark: number;
    }
  | { kind: "visits"; visits: number; distinctBusinesses: boolean; withinDays: number | null }
  | { kind: "secret_code"; code: string; hint: string };

/** `Challenge` in apps/web/lib/dashboard/contracts.ts. */
export interface ChallengeView {
  id: string;
  name: string;
  description: string;
  status: ChallengeStatus;
  startsAt: string | null;
  endsAt: string | null;
  goal: Goal;
  points: number;
  reward: { id: string; name: string } | null;
  repeat: "once" | "daily" | "weekly";
  businesses: { id: string; name: string }[];
  stats: { started: number | null; completions: number | null; pointsAwarded: number | null };
  updatedAt: string;
}

/** `ChallengeResults` in apps/web/lib/dashboard/contracts.ts. */
export interface ChallengeResultsView {
  questions: { id: string; prompt: string; correctRate: number; attempts: number }[] | null;
  progress: { step: number; people: number }[] | null;
  wrongGuesses: number | null;
  recent: { id: string; customer: { id: string; label: string }; at: string; detail: string }[];
}

/** A challenge as a player sees it: no answers, no code. */
export interface PlayerChallengeView {
  id: string;
  name: string;
  description: string;
  kind: "quiz" | "visits" | "secret_code";
  startsAt: string | null;
  endsAt: string | null;
  points: number;
  reward: { name: string } | null;
  repeat: "once" | "daily" | "weekly";
  goal:
    | {
        kind: "quiz";
        passMark: number;
        questions: { id: string; prompt: string; options: string[] }[];
      }
    | { kind: "visits"; visits: number; distinctBusinesses: boolean; withinDays: number | null }
    | { kind: "secret_code"; hint: string };
  progress: number;
  completed: boolean;
  attemptsLeft: number | null;
}

type Row = {
  id: string;
  name: string;
  description: string;
  kind: Goal["kind"];
  status: Stored;
  starts_at: string | null;
  ends_at: string | null;
  points: number;
  reward_id: string | null;
  reward_name: string | null;
  repeat: ChallengeView["repeat"];
  goal: StoredChallengeGoal;
  code: string | null;
  updated_at: string;
  today: string;
  businesses: { id: string; name: string }[];
  started: number | null;
  completions: number | null;
  points_awarded: number | null;
};

const ALLOWED: Record<ChallengeAction, ChallengeStatus[]> = {
  activate: ["draft"],
  pause: ["active", "scheduled"],
  resume: ["paused"],
  end: ["active", "paused", "scheduled"],
};

const PAST: Record<ChallengeAction, string> = {
  activate: "activated",
  pause: "paused",
  resume: "resumed",
  end: "ended",
};

@Injectable()
export class ChallengesService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  async list(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.views(tx, tenant, null) }));
  }

  async get(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant, id));
  }

  async create(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: ChallengeBody) {
    return this.tx(user, tenant, async (tx) => {
      await this.assertRefs(tx, tenant, body, null);
      const [row] = await tx
        .insert(challenges)
        .values({
          organizationId: tenant.organizationId,
          ...columns(body, null),
          createdBy: user.id,
        })
        .returning({ id: challenges.id });
      const id = row!.id;
      await this.replaceBusinesses(tx, tenant, id, body.businessIds);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "challenge.created",
        targetType: "challenge",
        targetId: id,
        eventMetadata: { name: body.name, kind: body.kind },
      });
      return this.view(tx, tenant, id);
    });
  }

  async update(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: ChallengeBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.lock(tx, tenant, id);
      if (current.status === "ended") {
        throw new ConflictException("This challenge has ended.", { errorCode: "CHALLENGE_ENDED" });
      }
      // Scheduled challenges (live but not started) can still change: nobody has played them.
      if (current.status === "live" && (await this.view(tx, tenant, id)).status !== "scheduled") {
        throw new ConflictException("Pause the challenge before editing it.", {
          errorCode: "CHALLENGE_LIVE",
        });
      }
      if (current.kind !== body.kind && current.status !== "draft") {
        throw new ConflictException(
          "A challenge's type can't change once it has been activated. Create a new challenge instead.",
          { errorCode: "CHALLENGE_GOAL_LOCKED" },
        );
      }
      await this.assertRefs(tx, tenant, body, id);
      // Keep question ids stable so results stay attached to the same question.
      await tx.update(challenges).set(columns(body, current.goal)).where(this.where(tenant, id));
      await this.replaceBusinesses(tx, tenant, id, body.businessIds);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "challenge.updated",
        targetType: "challenge",
        targetId: id,
        eventMetadata: { name: body.name },
      });
      return this.view(tx, tenant, id);
    });
  }

  async act(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    action: ChallengeAction,
  ) {
    return this.tx(user, tenant, async (tx) => {
      await this.lock(tx, tenant, id);
      const before = await this.view(tx, tenant, id);
      if (!ALLOWED[action].includes(before.status)) {
        throw new ConflictException(`A ${before.status} challenge can't be ${PAST[action]}.`, {
          errorCode: "CHALLENGE_STATUS",
        });
      }
      if (action === "activate" || action === "resume") {
        const today = await this.today(tx, tenant);
        if (before.endsAt && before.endsAt < today) {
          throw new ConflictException("Its end date has passed. Edit the dates first.", {
            errorCode: "CHALLENGE_DATES",
          });
        }
      }
      await tx
        .update(challenges)
        .set(
          action === "end"
            ? { status: "ended", endedAt: new Date() }
            : action === "pause"
              ? { status: "paused" }
              : action === "activate"
                ? { status: "live", publishedAt: new Date() }
                : { status: "live" },
        )
        .where(this.where(tenant, id));
      const after = await this.view(tx, tenant, id);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: `challenge.${action}`,
        targetType: "challenge",
        targetId: id,
        eventMetadata: { name: after.name, status: after.status },
      });
      return after;
    });
  }

  async results(user: AuthUser, tenant: TenantAccess, id: string): Promise<ChallengeResultsView> {
    return this.tx(user, tenant, async (tx) => {
      const c = await this.view(tx, tenant, id);
      const org = tenant.organizationId;

      let questions: ChallengeResultsView["questions"] = null;
      if (c.goal.kind === "quiz") {
        const r = await tx.execute<{ n: number; attempts: number; right: number }>(sql`
          select q.n::int as n, count(a.id)::int as attempts,
                 count(*) filter (where a.results[q.n])::int as right
          from generate_series(1, ${c.goal.questions.length}::int) as q(n)
          left join public.challenge_attempts a
            on a.organization_id = ${org}::uuid and a.challenge_id = ${id}::uuid
           and a.results is not null
          group by q.n order by q.n`);
        questions = c.goal.questions.map((q, i) => {
          const s = r.rows[i];
          const attempts = s?.attempts ?? 0;
          return {
            id: q.id,
            prompt: q.prompt,
            attempts,
            correctRate: attempts ? Math.round(((s?.right ?? 0) / attempts) * 100) / 100 : 0,
          };
        });
      }

      let progress: ChallengeResultsView["progress"] = null;
      if (c.goal.kind === "visits" && c.status !== "draft") {
        const r = await tx.execute<{ step: number; people: number }>(
          sql`select * from public.engage_challenge_visit_steps(${id}::uuid)`,
        );
        progress = r.rows.some((s) => s.people > 0) ? r.rows : null;
      }

      let wrongGuesses: number | null = null;
      if (c.goal.kind === "secret_code") {
        const r = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from public.challenge_attempts a
          where a.organization_id = ${org}::uuid and a.challenge_id = ${id}::uuid and not a.passed`);
        wrongGuesses = r.rows[0]?.n ?? 0;
      }

      const recent = await tx.execute<{
        id: string;
        customer_id: string;
        label: string | null;
        completed_at: string;
        detail: string;
      }>(sql`
        select cc.id, cc.customer_id, public.engage_customer_label(${org}::uuid, cc.customer_id) as label,
               cc.completed_at, cc.detail
        from public.challenge_completions cc
        where cc.organization_id = ${org}::uuid and cc.challenge_id = ${id}::uuid
        order by cc.completed_at desc, cc.id
        limit 8`);

      return {
        questions,
        progress,
        wrongGuesses,
        recent: recent.rows.map((x) => ({
          id: x.id,
          customer: { id: x.customer_id, label: x.label ?? "Guest" },
          at: iso(x.completed_at),
          detail: x.detail,
        })),
      };
    });
  }

  /* ---------- Players ---------- */

  async mine(user: AuthUser, organizationId: string, businessId: string | null) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        id: string;
        name: string;
        description: string;
        kind: PlayerChallengeView["kind"];
        starts_at: string | null;
        ends_at: string | null;
        points: number;
        reward_name: string | null;
        repeat: PlayerChallengeView["repeat"];
        goal: PlayerChallengeView["goal"];
        progress: number;
        completed: boolean;
        attempts_left: number | null;
      }>(sql`
        select id, name, description, kind,
               to_char(starts_at, 'YYYY-MM-DD') as starts_at,
               to_char(ends_at, 'YYYY-MM-DD') as ends_at,
               points, reward_name, repeat, goal, progress, completed, attempts_left
        from public.engage_my_challenges(${organizationId}::uuid, ${businessId}::uuid)`);
      return {
        items: r.rows.map((x): PlayerChallengeView => ({
          id: x.id,
          name: x.name,
          description: x.description,
          kind: x.kind,
          startsAt: x.starts_at,
          endsAt: x.ends_at,
          points: x.points,
          reward: x.reward_name ? { name: x.reward_name } : null,
          repeat: x.repeat,
          goal: x.goal,
          progress: x.progress,
          completed: x.completed,
          attemptsLeft: x.attempts_left === null ? null : Math.max(0, x.attempts_left),
        })),
      };
    });
  }

  async answerQuiz(user: AuthUser, id: string, answers: number[]) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        passed: boolean;
        correct: number;
        total: number;
        points_awarded: number;
        reward_claim_id: string | null;
      }>(sql`select * from public.engage_attempt_challenge_quiz(${id}::uuid,
               ${`{${answers.join(",")}}`}::int[])`);
      const x = r.rows[0]!;
      return {
        passed: x.passed,
        correct: x.correct,
        total: x.total,
        pointsAwarded: x.points_awarded,
        rewardClaimId: x.reward_claim_id,
      };
    });
  }

  async enterCode(user: AuthUser, id: string, code: string) {
    return this.asCustomer(user, async (tx) => {
      const r = await tx.execute<{
        passed: boolean;
        points_awarded: number;
        reward_claim_id: string | null;
      }>(sql`select * from public.engage_attempt_challenge_code(${id}::uuid, ${code})`);
      const x = r.rows[0]!;
      return {
        passed: x.passed,
        pointsAwarded: x.points_awarded,
        rewardClaimId: x.reward_claim_id,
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

  private asCustomer<T>(user: AuthUser, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, { userId: user.id }, fn);
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(challenges.organizationId, tenant.organizationId), eq(challenges.id, id));
  }

  private async today(tx: Transaction, tenant: TenantAccess) {
    const r = await tx.execute<{ today: string }>(
      sql`select to_char(public.engage_challenge_today(${tenant.organizationId}::uuid), 'YYYY-MM-DD') as today`,
    );
    return r.rows[0]!.today;
  }

  /**
   * Reads the challenge and, unless it has ended, locks it. Row-level security only lets the API
   * update challenges that haven't ended, so `FOR UPDATE` would skip an ended one.
   */
  private async lock(tx: Transaction, tenant: TenantAccess, id: string) {
    const columns = { status: challenges.status, kind: challenges.kind, goal: challenges.goal };
    const [row] = await tx.select(columns).from(challenges).where(this.where(tenant, id));
    if (!row) throw new NotFoundException("Challenge not found.");
    if (row.status === "ended") return row;
    const [locked] = await tx
      .select(columns)
      .from(challenges)
      .where(this.where(tenant, id))
      .for("update");
    return locked ?? { ...row, status: "ended" as const };
  }

  private async assertRefs(
    tx: Transaction,
    tenant: TenantAccess,
    body: ChallengeBody,
    id: string | null,
  ) {
    const org = tenant.organizationId;
    if (body.rewardId) {
      const r = await tx.execute(sql`
        select 1 from public.rewards r
        where r.organization_id = ${org}::uuid and r.id = ${body.rewardId}::uuid
          and r.status <> 'archived'`);
      if (!r.rows.length) {
        throw new UnprocessableEntityException("That reward no longer exists.", {
          errorCode: "UNKNOWN_REWARD",
        });
      }
    }
    if (body.businessIds.length) {
      const r = await tx.execute(sql`
        select b.id from public.businesses b
        where b.organization_id = ${org}::uuid
          and b.id in (${sql.join(
            body.businessIds.map((b) => sql`${b}::uuid`),
            sql`, `,
          )})`);
      if (r.rows.length !== body.businessIds.length) {
        throw new UnprocessableEntityException("One of the businesses no longer exists.", {
          errorCode: "UNKNOWN_BUSINESS",
        });
      }
    }
    if (body.code) {
      const r = await tx.execute<{ name: string }>(sql`
        select c.name from public.challenges c
        where c.organization_id = ${org}::uuid and c.code = ${body.code}
          and c.status <> 'ended' ${id ? sql`and c.id <> ${id}::uuid` : sql``}
        limit 1`);
      if (r.rows[0]) {
        throw new ConflictException(`${r.rows[0].name} already uses that code.`, {
          errorCode: "CODE_TAKEN",
        });
      }
    }
  }

  private async replaceBusinesses(
    tx: Transaction,
    tenant: TenantAccess,
    id: string,
    businessIds: string[],
  ) {
    const org = tenant.organizationId;
    await tx
      .delete(challengeBusinesses)
      .where(
        and(eq(challengeBusinesses.organizationId, org), eq(challengeBusinesses.challengeId, id)),
      );
    if (businessIds.length) {
      await tx
        .insert(challengeBusinesses)
        .values(
          businessIds.map((businessId) => ({ organizationId: org, challengeId: id, businessId })),
        );
    }
  }

  private async view(tx: Transaction, tenant: TenantAccess, id: string) {
    const [v] = await this.views(tx, tenant, id);
    if (!v) throw new NotFoundException("Challenge not found.");
    return v;
  }

  private async views(
    tx: Transaction,
    tenant: TenantAccess,
    id: string | null,
  ): Promise<ChallengeView[]> {
    const org = tenant.organizationId;
    const r = await tx.execute<Row>(sql`
      select c.id, c.name, c.description, c.kind, c.status,
             to_char(c.starts_at, 'YYYY-MM-DD') as starts_at,
             to_char(c.ends_at, 'YYYY-MM-DD') as ends_at,
             c.points, c.reward_id, rw.name as reward_name, c.repeat, c.goal, c.code, c.updated_at,
             to_char(public.engage_challenge_today(c.organization_id), 'YYYY-MM-DD') as today,
             coalesce((
               select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
               from public.challenge_businesses cb
               join public.businesses b on b.organization_id = cb.organization_id and b.id = cb.business_id
               where cb.challenge_id = c.id
             ), '[]'::jsonb) as businesses,
             s.started, s.completions, s.points_awarded
      from public.challenges c
      left join public.rewards rw on rw.organization_id = c.organization_id and rw.id = c.reward_id
      left join lateral public.engage_challenge_stats(c.id) s on c.status <> 'draft'
      where c.organization_id = ${org}::uuid
        ${id ? sql`and c.id = ${id}::uuid` : sql``}
      order by case c.status when 'live' then 0 when 'paused' then 1 when 'draft' then 2 else 3 end,
               c.updated_at desc, c.id`);
    return r.rows.map((c) => {
      const draft = c.status === "draft";
      return {
        id: c.id,
        name: c.name,
        description: c.description,
        status: displayStatus(c),
        startsAt: c.starts_at,
        endsAt: c.ends_at,
        goal: toGoal(c.goal, c.code),
        points: c.points,
        reward: c.reward_id ? { id: c.reward_id, name: c.reward_name ?? "" } : null,
        repeat: c.repeat,
        businesses: c.businesses,
        stats: {
          started: draft ? null : (c.started ?? 0),
          completions: draft ? null : (c.completions ?? 0),
          pointsAwarded: draft ? null : (c.points_awarded ?? 0),
        },
        updatedAt: iso(c.updated_at),
      };
    });
  }
}

/** Live challenges are "scheduled" before their start date and "ended" after their end date. */
function displayStatus(
  c: Pick<Row, "status" | "starts_at" | "ends_at" | "today">,
): ChallengeStatus {
  if (c.status !== "live") return c.status;
  if (c.ends_at && c.ends_at < c.today) return "ended";
  if (c.starts_at && c.starts_at > c.today) return "scheduled";
  return "active";
}

function toGoal(g: StoredChallengeGoal, code: string | null): Goal {
  return g.kind === "secret_code" ? { kind: "secret_code", code: code ?? "", hint: g.hint } : g;
}

/** The stored goal for a body; reuses question ids by position when the caller didn't send any. */
function goalOf(b: ChallengeBody, previous: StoredChallengeGoal | null): StoredChallengeGoal {
  if (b.kind === "quiz") {
    const old = previous?.kind === "quiz" ? previous.questions : [];
    const used = new Set<string>();
    return {
      kind: "quiz",
      passMark: b.passMark,
      questions: b.questions.map((q, i) => {
        let id = q.id && !used.has(q.id) ? q.id : (old[i]?.id ?? "");
        if (!id || used.has(id)) id = `q-${randomUUID().slice(0, 8)}`;
        used.add(id);
        return { id, prompt: q.prompt, options: q.options.map((o) => o.text), correct: q.correct };
      }),
    };
  }
  if (b.kind === "visits") {
    return {
      kind: "visits",
      visits: b.visits,
      distinctBusinesses: b.distinctBusinesses,
      withinDays: b.withinDays,
    };
  }
  return { kind: "secret_code", hint: b.hint };
}

function columns(b: ChallengeBody, previous: StoredChallengeGoal | null) {
  return {
    name: b.name,
    description: b.description,
    kind: b.kind,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    points: b.points,
    rewardId: b.rewardId,
    repeat: b.repeat,
    goal: goalOf(b, previous),
    code: b.code,
  };
}
