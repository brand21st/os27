/*
 * DEMO MODE — levels and achievements. Each demo customer's XP is worked out from their demo
 * activity (verified visits, plus generated hunt, challenge and contest progress) using the
 * current XP rules, so changing a rule or a level visibly moves people between levels.
 */
import type {
  Achievement,
  AchievementCriterion,
  AchievementInputParsed,
  GameOverview,
  GameSettings,
  GameSettingsInputParsed,
  XpSource,
} from "./contracts";
import { demoChallenges } from "./demo-challenges";
import { demoContests } from "./demo-contests";
import { demoCustomers } from "./demo-customers";
import { demoLeaderboards } from "./demo-leaderboards";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { demoHuntsSnapshot } from "./hunt-queries";
import { demoNetworkSnapshot } from "./network-queries";
import { demoState } from "./reward-queries";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

function hash(s: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

interface Store {
  settings: GameSettings;
  achievements: Achievement[];
}

function seed(orgId: string): Store {
  const rewards = demoState(orgId).rewards;
  const perk = (id: string) => {
    const r = rewards.find((x) => x.id === id);
    return r ? { id: r.id, name: r.name } : null;
  };
  const at = iso(DEMO_NOW - 12 * DAY);
  const badge = (
    a: Omit<Achievement, "earned" | "updatedAt" | "status" | "secret"> &
      Partial<Pick<Achievement, "status" | "secret">>,
  ): Achievement => ({ status: "active", secret: false, earned: null, updatedAt: at, ...a });

  if (orgId === "demo-festival")
    return {
      settings: {
        levels: [
          { id: "lv-1", name: "Explorer", xp: 0, perk: null },
          { id: "lv-2", name: "Wanderer", xp: 80, perk: null },
          { id: "lv-3", name: "Pathfinder", xp: 200, perk: perk("r-wallpaper") },
          { id: "lv-4", name: "Trailblazer", xp: 320, perk: perk("r-tote") },
          { id: "lv-5", name: "Legend", xp: 420, perk: perk("r-priority") },
        ],
        xp: {
          verified_visit: 10,
          checkpoint: 25,
          hunt_completed: 100,
          challenge_completed: 50,
          contest_entry: 20,
        },
        dailyCap: 300,
        updatedAt: at,
      },
      achievements: [
        badge({
          id: "ac-first",
          name: "First steps",
          description: "Make your first verified visit.",
          icon: "footprints",
          criterion: "visits",
          threshold: 1,
          xp: 10,
        }),
        badge({
          id: "ac-explorer",
          name: "Town explorer",
          description: "Visit 4 different businesses.",
          icon: "compass",
          criterion: "distinct_businesses",
          threshold: 4,
          xp: 50,
        }),
        badge({
          id: "ac-hunter",
          name: "Treasure hunter",
          description: "Finish a treasure hunt.",
          icon: "map",
          criterion: "hunts_completed",
          threshold: 1,
          xp: 75,
        }),
        badge({
          id: "ac-champ",
          name: "Challenge champ",
          description: "Complete 3 challenges.",
          icon: "trophy",
          criterion: "challenges_completed",
          threshold: 3,
          xp: 100,
        }),
        badge({
          id: "ac-streak",
          name: "On fire",
          description: "Come back 7 days in a row.",
          icon: "flame",
          criterion: "streak_days",
          threshold: 7,
          xp: 150,
        }),
        badge({
          id: "ac-regular",
          name: "Festival regular",
          description: "Make 10 verified visits.",
          icon: "coffee",
          criterion: "visits",
          threshold: 10,
          xp: 100,
          secret: true,
        }),
        badge({
          id: "ac-launch",
          name: "Launch week",
          description: "Make 3 verified visits in the first edition’s launch week.",
          icon: "star",
          criterion: "visits",
          threshold: 3,
          xp: 30,
          status: "retired",
        }),
      ],
    };
  if (orgId === "demo-retail")
    return {
      settings: {
        levels: [
          { id: "lv-1", name: "Newcomer", xp: 0, perk: null },
          { id: "lv-2", name: "Regular", xp: 60, perk: null },
          { id: "lv-3", name: "Insider", xp: 120, perk: perk("r-bag") },
          { id: "lv-4", name: "VIP", xp: 160, perk: perk("r-members") },
        ],
        xp: {
          verified_visit: 10,
          checkpoint: 20,
          hunt_completed: 80,
          challenge_completed: 40,
          contest_entry: 0,
        },
        dailyCap: null,
        updatedAt: at,
      },
      achievements: [
        badge({
          id: "ac-first",
          name: "First visit",
          description: "Make your first verified visit.",
          icon: "footprints",
          criterion: "visits",
          threshold: 1,
          xp: 10,
        }),
        badge({
          id: "ac-loyal",
          name: "Loyal regular",
          description: "Make 8 verified visits.",
          icon: "crown",
          criterion: "visits",
          threshold: 8,
          xp: 80,
        }),
        badge({
          id: "ac-both",
          name: "Both stores",
          description: "Shop at both stores.",
          icon: "compass",
          criterion: "distinct_businesses",
          threshold: 2,
          xp: 40,
        }),
      ],
    };
  return {
    settings: {
      levels: [
        { id: "lv-1", name: "Starter", xp: 0, perk: null },
        { id: "lv-2", name: "Regular", xp: 100, perk: null },
      ],
      xp: {
        verified_visit: 10,
        checkpoint: 0,
        hunt_completed: 0,
        challenge_completed: 0,
        contest_entry: 0,
      },
      dailyCap: null,
      updatedAt: at,
    },
    achievements: [],
  };
}

const store: Record<string, Store> = {};
const get = (orgId: string) => (store[orgId] ??= seed(orgId));

/* ---------- Per-person activity ---------- */

type Activity = Record<AchievementCriterion, number> & { contest_entries: number };

function activity(orgId: string) {
  const people = demoCustomers(orgId);
  const businesses = Math.max(1, demoNetworkSnapshot(orgId).businesses.length);
  const live = demoHuntsSnapshot(orgId).filter((h) => h.stats.participants !== null);
  const cps = live.reduce((a, h) => a + h.checkpoints.length, 0);
  const huntShare = live.length ? 0.55 : 0;
  const doneChallenges = demoChallenges(orgId).filter((c) => (c.stats.completions ?? 0) > 0).length;
  const contestShare = demoContests(orgId).some((c) => c.status !== "draft") ? 0.12 : 0;
  return people.map((p) => {
    const visits = p.counts.verifiedActions;
    const checkpoints =
      cps && hash(p.id, 11) < huntShare ? 1 + Math.floor(hash(p.id, 12) * cps) : 0;
    const a: Activity = {
      visits,
      distinct_businesses: Math.min(visits, 1 + Math.floor(hash(p.id, 13) * businesses)),
      checkpoints,
      hunts_completed: cps && checkpoints >= cps ? 1 : 0,
      challenges_completed: Math.floor(hash(p.id, 14) ** 2 * (doneChallenges + 1)),
      streak_days: visits ? 1 + Math.floor(hash(p.id, 15) ** 3 * 14) : 0,
      contest_entries: hash(p.id, 16) < contestShare ? 1 : 0,
    };
    return { id: p.id, a };
  });
}

function xpOf(s: GameSettings, a: Activity) {
  const x: Record<XpSource, number> = {
    verified_visit: a.visits,
    checkpoint: a.checkpoints,
    hunt_completed: a.hunts_completed,
    challenge_completed: a.challenges_completed,
    contest_entry: a.contest_entries,
  };
  return (Object.keys(x) as XpSource[]).reduce((t, k) => t + x[k] * s.xp[k], 0);
}

function earnedCount(people: { a: Activity }[], b: Pick<Achievement, "criterion" | "threshold">) {
  return people.filter((p) => p.a[b.criterion] >= b.threshold).length;
}

/* ---------- Reads ---------- */

export function demoGameSettings(orgId: string): GameSettings {
  return structuredClone(get(orgId).settings);
}

export function demoAchievements(orgId: string): Achievement[] {
  const people = activity(orgId);
  return get(orgId).achievements.map((b) => ({
    ...structuredClone(b),
    earned: earnedCount(people, b),
  }));
}

export function demoGameOverview(orgId: string): GameOverview {
  const s = get(orgId).settings;
  const people = activity(orgId);
  const xps = people.map((p) => xpOf(s, p.a)).filter((x) => x > 0);
  const levels = s.levels.map((l, i) => ({
    id: l.id,
    name: l.name,
    xp: l.xp,
    players: xps.filter((x) => x >= l.xp && (i === s.levels.length - 1 || x < s.levels[i + 1].xp))
      .length,
  }));
  const hunts = demoHuntsSnapshot(orgId);
  const cps = hunts.flatMap((h) => h.checkpoints);
  const challenges = demoChallenges(orgId);
  const boards = demoLeaderboards(orgId);
  const contests = demoContests(orgId);
  return {
    players: xps.length,
    levels,
    achievementsEarned: demoAchievements(orgId).reduce((a, b) => a + (b.earned ?? 0), 0),
    hunts: { active: hunts.filter((h) => h.status === "active").length, total: hunts.length },
    checkpoints: {
      physical: cps.filter((c) => c.kind === "physical").length,
      digital: cps.filter((c) => c.kind === "digital").length,
    },
    challenges: {
      live: challenges.filter((c) => c.status === "active").length,
      total: challenges.length,
    },
    leaderboards: { live: boards.filter((b) => b.status === "live").length, total: boards.length },
    contests: { open: contests.filter((c) => c.status === "open").length, total: contests.length },
  };
}

/* ---------- Writes ---------- */

let last = DEMO_NOW;
const writeTime = () => iso((last = Math.max(last + 1000, DEMO_NOW)));

export function saveDemoGameSettings(orgId: string, i: GameSettingsInputParsed): GameSettings {
  const st = get(orgId);
  const rewards = demoState(orgId).rewards;
  const levels = i.levels.map((l, n) => {
    const r = l.perkId ? rewards.find((x) => x.id === l.perkId) : null;
    if (l.perkId && !r) throw new Error(`The perk for ${l.name} no longer exists.`);
    return {
      id: l.id ?? `lv-${Date.now().toString(36)}-${n}`,
      name: l.name,
      xp: l.xp,
      perk: r ? { id: r.id, name: r.name } : null,
    };
  });
  st.settings = {
    levels,
    xp: { ...i.xp },
    dailyCap: i.dailyCap ? Number(i.dailyCap) : null,
    updatedAt: writeTime(),
  };
  recordDemoAudit(orgId, {
    action: "gamification.levels_updated",
    category: "gamification",
    summary: `Updated the levels and XP rules (${levels.length} levels)`,
    target: { type: "gamification", id: "levels", name: "Levels and XP" },
  });
  return structuredClone(st.settings);
}

const target = (b: Achievement) => ({ type: "achievement", id: b.id, name: b.name });

function findBadge(orgId: string, id: string) {
  const b = get(orgId).achievements.find((x) => x.id === id);
  if (!b) throw new Error("That achievement no longer exists.");
  return b;
}

export function saveDemoAchievement(
  orgId: string,
  i: AchievementInputParsed,
  id?: string,
): Achievement {
  const st = get(orgId);
  const prev = id ? findBadge(orgId, id) : null;
  if (prev?.status === "retired") throw new Error("Restore it before editing.");
  const clash = st.achievements.find(
    (b) => b.id !== id && b.name.toLowerCase() === i.name.toLowerCase(),
  );
  if (clash) throw new Error(`There is already an achievement called ${clash.name}.`);
  const earned = prev ? earnedCount(activity(orgId), prev) : 0;
  if (prev && earned > 0 && (prev.criterion !== i.criterion || prev.threshold !== i.threshold))
    throw new Error(
      "People have already earned this, so what it takes can’t change. Retire it and create a new one.",
    );
  const b: Achievement = {
    id: prev?.id ?? `ac-${Date.now().toString(36)}`,
    ...i,
    status: "active",
    earned: null,
    updatedAt: writeTime(),
  };
  if (prev) st.achievements[st.achievements.indexOf(prev)] = b;
  else st.achievements.unshift(b);
  recordDemoAudit(orgId, {
    action: prev ? "achievement.updated" : "achievement.created",
    category: "gamification",
    summary: `${prev ? "Updated" : "Created"} the achievement ${b.name}`,
    target: target(b),
  });
  return { ...structuredClone(b), earned: earnedCount(activity(orgId), b) };
}

export type AchievementAction = "retire" | "restore" | "delete";

export function demoAchievementAction(orgId: string, id: string, action: AchievementAction) {
  const st = get(orgId);
  const b = findBadge(orgId, id);
  const earned = earnedCount(activity(orgId), b);
  if (action === "delete") {
    if (earned > 0)
      throw new Error("People have earned this, so it can only be retired, not deleted.");
    st.achievements.splice(st.achievements.indexOf(b), 1);
  } else {
    if ((action === "retire") !== (b.status === "active"))
      throw new Error(`It’s already ${b.status === "active" ? "active" : "retired"}.`);
    b.status = action === "retire" ? "retired" : "active";
    b.updatedAt = writeTime();
  }
  recordDemoAudit(orgId, {
    action: `achievement.${action}`,
    category: "gamification",
    summary: `${{ retire: "Retired", restore: "Restored", delete: "Deleted" }[action]} the achievement ${b.name}`,
    target: action === "delete" ? null : target(b),
  });
  return { ...structuredClone(b), earned };
}
