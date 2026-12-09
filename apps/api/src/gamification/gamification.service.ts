import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { achievements, type DatabaseHandle, type Transaction, withTenant } from "@engage/database";
import { and, eq, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import {
  type AchievementBody,
  type GameSettingsBody,
  XP_SOURCES,
  type XpSource,
} from "./gamification.schemas.js";

const iso = (v: string | Date) => new Date(v).toISOString();

/** `GameSettings` in apps/web/lib/dashboard/contracts.ts. `updatedAt` is null until first saved. */
export interface GameSettingsView {
  levels: { id: string; name: string; xp: number; perk: { id: string; name: string } | null }[];
  xp: Record<XpSource, number>;
  dailyCap: number | null;
  updatedAt: string | null;
}

/**
 * `GameOverview` in apps/web/lib/dashboard/contracts.ts. Hunts and checkpoints are null
 * because treasure hunts don't record anything yet.
 */
export interface GameOverviewView {
  players: number;
  levels: { id: string; name: string; xp: number; players: number }[];
  achievementsEarned: number;
  hunts: { active: number; total: number } | null;
  checkpoints: { physical: number; digital: number } | null;
  challenges: { live: number; total: number };
  leaderboards: { live: number; total: number };
  contests: { open: number; total: number } | null;
}

/** `Achievement` in apps/web/lib/dashboard/contracts.ts. */
export interface AchievementView {
  id: string;
  name: string;
  description: string;
  icon: AchievementBody["icon"];
  criterion: AchievementBody["criterion"];
  threshold: number;
  xp: number;
  secret: boolean;
  status: "active" | "retired";
  earned: number;
  updatedAt: string;
}

/** What a player sees: their XP, level and achievements, without unearned secret ones. */
export interface PlayerGameView {
  xp: number;
  todayXp: number;
  dailyCap: number | null;
  level: { id: string; name: string; xp: number } | null;
  nextLevel: { id: string; name: string; xp: number } | null;
  achievements: {
    id: string;
    name: string;
    description: string;
    icon: string;
    criterion: string;
    threshold: number;
    xp: number;
    progress: number;
    earnedAt: string | null;
  }[];
}

export type AchievementAction = "retire" | "restore";

const ZERO_RULES = Object.fromEntries(XP_SOURCES.map((s) => [s, 0])) as Record<XpSource, number>;

@Injectable()
export class GamificationService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /* ---------- Levels and XP rules ---------- */

  async settings(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, (tx) => this.readSettings(tx, tenant));
  }

  async saveSettings(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: GameSettingsBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      await tx.execute(sql`
        select public.engage_save_game_settings(
          ${JSON.stringify(body.levels)}::jsonb, ${JSON.stringify(body.xp)}::jsonb,
          ${body.dailyCap}::int)`);
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "gamification.levels_updated",
        targetType: "gamification",
        targetId: tenant.organizationId,
        eventMetadata: {
          name: "Levels and XP",
          levels: body.levels.length,
          dailyCap: body.dailyCap,
        },
      });
      return this.readSettings(tx, tenant);
    });
  }

  async overview(user: AuthUser, tenant: TenantAccess): Promise<GameOverviewView> {
    return this.tx(user, tenant, async (tx) => {
      const org = tenant.organizationId;
      const r = await tx.execute<{
        game: {
          players: number;
          levels: { id: string; players: number }[];
          achievementsEarned: number;
        };
        challenges_live: number;
        challenges_total: number;
        boards_live: number;
        boards_total: number;
        contests_open: number;
        contests_total: number;
      }>(sql`
        select public.engage_game_overview(${org}::uuid) as game,
          (select count(*)::int from public.challenges c
           where c.organization_id = ${org}::uuid and c.status = 'live'
             and coalesce(c.starts_at, public.engage_challenge_today(c.organization_id))
                 <= public.engage_challenge_today(c.organization_id)
             and coalesce(c.ends_at, public.engage_challenge_today(c.organization_id))
                 >= public.engage_challenge_today(c.organization_id)) as challenges_live,
          (select count(*)::int from public.challenges c
           where c.organization_id = ${org}::uuid) as challenges_total,
          (select count(*)::int from public.leaderboards b
           where b.organization_id = ${org}::uuid and b.status = 'live') as boards_live,
          (select count(*)::int from public.leaderboards b
           where b.organization_id = ${org}::uuid) as boards_total,
          (select count(*)::int from public.contests c
           where c.organization_id = ${org}::uuid
             and public.engage_contest_display_status(c) = 'open') as contests_open,
          (select count(*)::int from public.contests c
           where c.organization_id = ${org}::uuid) as contests_total`);
      const row = r.rows[0]!;
      const settings = await this.readSettings(tx, tenant);
      const counts = new Map(row.game.levels.map((l) => [l.id, l.players]));
      return {
        players: row.game.players,
        levels: settings.levels.map((l) => ({
          id: l.id,
          name: l.name,
          xp: l.xp,
          players: counts.get(l.id) ?? 0,
        })),
        achievementsEarned: row.game.achievementsEarned,
        hunts: null,
        checkpoints: null,
        challenges: { live: row.challenges_live, total: row.challenges_total },
        leaderboards: { live: row.boards_live, total: row.boards_total },
        contests: { open: row.contests_open, total: row.contests_total },
      };
    });
  }

  /* ---------- Achievements ---------- */

  async achievements(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.views(tx, tenant, null) }));
  }

  async createAchievement(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: AchievementBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      await this.assertName(tx, tenant, body.name, null);
      const [row] = await tx
        .insert(achievements)
        .values({ organizationId: tenant.organizationId, ...body, createdBy: user.id })
        .returning({ id: achievements.id });
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "achievement.created",
        targetType: "achievement",
        targetId: row!.id,
        eventMetadata: { name: body.name, criterion: body.criterion, threshold: body.threshold },
      });
      return this.view(tx, tenant, row!.id);
    });
  }

  async updateAchievement(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: AchievementBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.view(tx, tenant, id);
      if (current.status === "retired") {
        throw new ConflictException("Restore it before editing.", {
          errorCode: "ACHIEVEMENT_RETIRED",
        });
      }
      if (
        current.earned > 0 &&
        (current.criterion !== body.criterion || current.threshold !== body.threshold)
      ) {
        throw new ConflictException(
          "People have already earned this, so what it takes can’t change. Retire it and create a new one.",
          { errorCode: "ACHIEVEMENT_LOCKED" },
        );
      }
      await this.assertName(tx, tenant, body.name, id);
      await tx.update(achievements).set(body).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "achievement.updated",
        targetType: "achievement",
        targetId: id,
        eventMetadata: { name: body.name },
      });
      return this.view(tx, tenant, id);
    });
  }

  async actAchievement(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    action: AchievementAction,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.view(tx, tenant, id);
      const target = action === "retire" ? "retired" : "active";
      if (current.status === target) {
        throw new ConflictException(`It’s already ${target}.`, {
          errorCode: "ACHIEVEMENT_STATUS",
        });
      }
      await tx.update(achievements).set({ status: target }).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: `achievement.${action}`,
        targetType: "achievement",
        targetId: id,
        eventMetadata: { name: current.name },
      });
      return this.view(tx, tenant, id);
    });
  }

  async deleteAchievement(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.view(tx, tenant, id);
      if (current.earned > 0) {
        throw new ConflictException(
          "People have earned this, so it can only be retired, not deleted.",
          { errorCode: "ACHIEVEMENT_EARNED" },
        );
      }
      await tx.delete(achievements).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "achievement.delete",
        targetType: "achievement",
        targetId: id,
        eventMetadata: { name: current.name },
      });
      return current;
    });
  }

  /* ---------- Player ---------- */

  async mine(user: AuthUser, organizationId: string): Promise<PlayerGameView> {
    return withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<{ g: PlayerGameView }>(
        sql`select public.engage_my_game(${organizationId}::uuid) as g`,
      );
      const g = r.rows[0]!.g;
      return {
        ...g,
        achievements: g.achievements.map((a) => ({
          ...a,
          earnedAt: a.earnedAt ? iso(a.earnedAt) : null,
        })),
      };
    });
  }

  /* ---------- Internals ---------- */

  private async readSettings(tx: Transaction, tenant: TenantAccess): Promise<GameSettingsView> {
    const org = tenant.organizationId;
    const s = await tx.execute<{
      xp_rules: Record<XpSource, number>;
      daily_cap: number | null;
      updated_at: string;
    }>(
      sql`select xp_rules, daily_cap, updated_at from public.game_settings
          where organization_id = ${org}::uuid`,
    );
    const levels = await tx.execute<{
      id: string;
      name: string;
      xp: number;
      perk_id: string | null;
      perk_name: string | null;
      updated_at: string;
    }>(sql`
      select l.id, l.name, l.xp, l.perk_reward_id as perk_id, r.name as perk_name, l.updated_at
      from public.game_levels l
      left join public.rewards r on r.organization_id = l.organization_id and r.id = l.perk_reward_id
      where l.organization_id = ${org}::uuid
      order by l.position`);
    const settings = s.rows[0];
    // The latest change to either the rules or a level, so the form reloads after any save.
    const stamps = [settings?.updated_at, ...levels.rows.map((l) => l.updated_at)]
      .filter((v): v is string => !!v)
      .map((v) => new Date(v).getTime());
    return {
      levels: levels.rows.map((l) => ({
        id: l.id,
        name: l.name,
        xp: l.xp,
        // The perk's reward may be hidden from this caller; keep the id so saving doesn't drop it.
        perk: l.perk_id ? { id: l.perk_id, name: l.perk_name ?? "Reward" } : null,
      })),
      xp: { ...ZERO_RULES, ...(settings?.xp_rules ?? {}) },
      dailyCap: settings?.daily_cap ?? null,
      updatedAt: stamps.length ? new Date(Math.max(...stamps)).toISOString() : null,
    };
  }

  private async views(tx: Transaction, tenant: TenantAccess, id: string | null) {
    const org = tenant.organizationId;
    const r = await tx.execute<{
      id: string;
      name: string;
      description: string;
      icon: AchievementView["icon"];
      criterion: AchievementView["criterion"];
      threshold: number;
      xp: number;
      secret: boolean;
      status: AchievementView["status"];
      updated_at: string;
      earned: number;
    }>(sql`
      select a.id, a.name, a.description, a.icon, a.criterion, a.threshold, a.xp, a.secret,
             a.status, a.updated_at, coalesce(c.earned, 0)::int as earned
      from public.achievements a
      left join public.engage_achievement_counts(${org}::uuid) c on c.achievement_id = a.id
      where a.organization_id = ${org}::uuid
        and (${id}::uuid is null or a.id = ${id}::uuid)
      order by a.status, a.created_at desc`);
    return r.rows.map((a): AchievementView => ({
      id: a.id,
      name: a.name,
      description: a.description,
      icon: a.icon,
      criterion: a.criterion,
      threshold: a.threshold,
      xp: a.xp,
      secret: a.secret,
      status: a.status,
      earned: a.earned,
      updatedAt: iso(a.updated_at),
    }));
  }

  private async view(tx: Transaction, tenant: TenantAccess, id: string) {
    const [a] = await this.views(tx, tenant, id);
    if (!a) {
      throw new NotFoundException("That achievement no longer exists.");
    }
    return a;
  }

  private async assertName(tx: Transaction, tenant: TenantAccess, name: string, id: string | null) {
    const r = await tx.execute<{ name: string }>(sql`
      select name from public.achievements
      where organization_id = ${tenant.organizationId}::uuid and lower(name) = lower(${name})
        and (${id}::uuid is null or id <> ${id}::uuid)`);
    if (r.rows[0]) {
      throw new ConflictException(`There is already an achievement called ${r.rows[0].name}.`, {
        errorCode: "ACHIEVEMENT_NAME_TAKEN",
      });
    }
  }

  private where(tenant: TenantAccess, id: string) {
    return and(eq(achievements.organizationId, tenant.organizationId), eq(achievements.id, id));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}
