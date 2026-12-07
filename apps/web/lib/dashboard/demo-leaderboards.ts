/*
 * DEMO MODE — leaderboards. Standings are worked out from the other demo data (the hunt's
 * demo leaderboard, challenge completion counts and demo customers' points), so the numbers
 * agree with those pages. Nicknames are generated; nobody here is a real person.
 */
import type {
  Leaderboard,
  LeaderboardInputParsed,
  LeaderboardPrize,
  LeaderboardSource,
  LeaderboardStanding,
  LeaderboardStandings,
} from "./contracts";
import { demoChallenges } from "./demo-challenges";
import { demoCustomers } from "./demo-customers";
import { demoLeaderboard } from "./demo-hunts";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { demoHuntsSnapshot } from "./hunt-queries";
import { demoState } from "./reward-queries";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

interface Row {
  b: Leaderboard;
  /** Standings frozen when the board closed. */
  frozen?: LeaderboardStandings;
}

function hash(s: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

const FIRST = [
  "Chai",
  "Lantern",
  "Quiet",
  "River",
  "Spice",
  "Hill",
  "Sunny",
  "Night",
  "Map",
  "Kite",
];
const SECOND = [
  "Fox",
  "Koala",
  "Runner",
  "Trail",
  "Hopper",
  "Owl",
  "Maker",
  "Chaser",
  "Seeker",
  "Wren",
];
const nickname = (id: string) =>
  `${FIRST[Math.floor(hash(id, 1) * 10)]}${SECOND[Math.floor(hash(id, 2) * 10)]}${Math.floor(hash(id, 3) * 90) + 10}`;
const anonymous = (id: string) => `Player ${1000 + Math.floor(hash(id, 4) * 9000)}`;

/* ---------- Seed ---------- */

function seed(orgId: string): Row[] {
  const rewards = demoState(orgId).rewards;
  const prize = (fromRank: number, toRank: number, id: string): LeaderboardPrize[] => {
    const r = rewards.find((x) => x.id === id);
    return r ? [{ fromRank, toRank, reward: { id: r.id, name: r.name } }] : [];
  };
  const hunt = (id: string) => {
    const h = demoHuntsSnapshot(orgId).find((x) => x.id === id);
    return { id, name: h?.name ?? id };
  };
  const base = {
    description: "",
    startsAt: null,
    endsAt: null,
    prizes: [] as LeaderboardPrize[],
    stats: { players: null },
    closedAt: null,
    updatedAt: iso(DEMO_NOW - 9 * DAY),
  };
  if (orgId === "demo-festival")
    return [
      {
        b: {
          ...base,
          id: "lb-town",
          name: "Town Treasure Hunt — top hunters",
          description: "Shown on the big screen at the bandstand and on the hunt page.",
          status: "live",
          source: { kind: "hunt", hunt: hunt("h-town"), rankBy: "points" },
          period: "all_time",
          size: 10,
          visibility: "public",
          display: "nickname",
          prizes: [...prize(1, 1, "r-priority"), ...prize(2, 3, "r-tote")],
        },
      },
      {
        b: {
          ...base,
          id: "lb-champs",
          name: "Festival challenge champions",
          description: "Most challenges completed during this edition.",
          status: "live",
          source: { kind: "challenges", challenges: [] },
          period: "custom",
          startsAt: "2026-11-20",
          endsAt: "2026-12-31",
          size: 25,
          visibility: "public",
          display: "nickname",
          prizes: prize(1, 5, "r-bonus"),
        },
      },
      {
        b: {
          ...base,
          id: "lb-week",
          name: "Top earners this week",
          status: "live",
          source: { kind: "loyalty" },
          period: "this_week",
          size: 10,
          visibility: "participants",
          display: "anonymous",
        },
      },
      {
        b: {
          ...base,
          id: "lb-winter",
          name: "Winter Lights Trail — fastest finishers",
          status: "draft",
          source: { kind: "hunt", hunt: hunt("h-winter"), rankBy: "fastest" },
          period: "all_time",
          size: 25,
          visibility: "participants",
          display: "nickname",
          updatedAt: iso(DEMO_NOW - 2 * DAY),
        },
      },
      {
        b: {
          ...base,
          id: "lb-opening",
          name: "Opening fortnight points sprint",
          description: "Most points earned across the network in the festival’s first two weeks.",
          status: "closed",
          source: { kind: "loyalty" },
          period: "custom",
          startsAt: "2026-11-20",
          endsAt: "2026-12-03",
          size: 10,
          visibility: "public",
          display: "nickname",
          prizes: prize(1, 3, "r-coffee"),
          closedAt: "2026-12-04T04:30:00.000Z",
          updatedAt: "2026-12-04T04:30:00.000Z",
        },
      },
    ];
  if (orgId === "demo-retail")
    return [
      {
        b: {
          ...base,
          id: "lb-regulars",
          name: "Regulars of the month",
          description: "Most points earned this month at both stores.",
          status: "live",
          source: { kind: "loyalty" },
          period: "this_month",
          size: 10,
          visibility: "participants",
          display: "nickname",
          prizes: prize(1, 1, "r-members"),
        },
      },
      {
        b: {
          ...base,
          id: "lb-trail",
          name: "Mall to Main Street Trail",
          status: "draft",
          source: { kind: "hunt", hunt: hunt("h-trail"), rankBy: "checkpoints" },
          period: "all_time",
          size: 10,
          visibility: "participants",
          display: "nickname",
        },
      },
    ];
  return [];
}

const store: Record<string, Row[]> = {};
const rows = (orgId: string) => (store[orgId] ??= seed(orgId));

function find(orgId: string, id: string) {
  const r = rows(orgId).find((x) => x.b.id === id);
  if (!r) throw new Error("That leaderboard no longer exists.");
  return r;
}

/* ---------- Ranking ---------- */

/** Share of all-time activity that falls in the board's period, per person. */
function periodShare(b: Leaderboard, id: string) {
  const h = hash(id + b.id, 7);
  switch (b.period) {
    case "all_time":
      return 1;
    case "this_month":
      return 0.25 + h * 0.35;
    case "this_week":
      return 0.06 + h * 0.18;
    case "custom": {
      if (!b.startsAt || !b.endsAt) return 1;
      const days = (Date.parse(b.endsAt) - Date.parse(b.startsAt)) / DAY + 1;
      return Math.min(1, (days / 90) * (0.5 + h));
    }
  }
}

/** Only people who did something during the period can score in it. */
function activeIn(b: Leaderboard, p: { firstSeenAt: string; lastActiveAt: string }) {
  const d = new Date(DEMO_NOW);
  const from =
    b.period === "this_week"
      ? DEMO_NOW - ((d.getUTCDay() + 6) % 7) * DAY - (DEMO_NOW % DAY)
      : b.period === "this_month"
        ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
        : b.period === "custom" && b.startsAt
          ? Date.parse(b.startsAt)
          : 0;
  const to = b.period === "custom" && b.endsAt ? Date.parse(b.endsAt) + DAY : Infinity;
  return Date.parse(p.lastActiveAt) >= from && Date.parse(p.firstSeenAt) < to;
}

/** No shared places: on equal scores, whoever reached the score first ranks higher. */
function rankRows(
  b: Leaderboard,
  scored: Omit<LeaderboardStanding, "rank" | "player" | "prize">[],
  names: (i: number, id: string) => string,
): LeaderboardStanding[] {
  return scored.slice(0, b.size).map((s, i) => {
    const prize = b.prizes.find((p) => i + 1 >= p.fromRank && i + 1 <= p.toRank);
    return {
      ...s,
      rank: i + 1,
      player: names(i, s.customer?.id ?? String(i)),
      prize: prize ? prize.reward : null,
    };
  });
}

const fmtShort = (t: string) =>
  new Date(t).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });

function compute(
  orgId: string,
  b: Leaderboard,
): { standings: LeaderboardStandings; players: number } {
  const asOf = iso(DEMO_NOW);
  const people = demoCustomers(orgId);
  const src = b.source;
  const empty = (scoreLabel: string) => ({ standings: { asOf, scoreLabel, rows: [] }, players: 0 });

  if (src.kind === "hunt") {
    const label = src.rankBy === "points" ? "Points" : "Checkpoints";
    const h = demoHuntsSnapshot(orgId).find((x) => x.id === src.hunt.id);
    if (!h || h.stats.participants === null) return empty(label);
    const total = h.checkpoints.length;
    const entries = demoLeaderboard(
      { ...h, leaderboard: { ...h.leaderboard, enabled: true, display: "nickname" } },
      Math.max(b.size, 10),
    ).map((e, i) => ({
      e,
      customer: people[i] ? { id: people[i].id, label: people[i].label } : null,
    }));
    if (src.rankBy === "checkpoints")
      entries.sort((x, y) => y.e.checkpoints - x.e.checkpoints || y.e.points - x.e.points);
    if (src.rankBy === "fastest")
      entries.sort((x, y) =>
        x.e.finishedAt && y.e.finishedAt
          ? x.e.finishedAt.localeCompare(y.e.finishedAt)
          : x.e.finishedAt
            ? -1
            : y.e.finishedAt
              ? 1
              : y.e.checkpoints - x.e.checkpoints,
      );
    const scored = entries.map(({ e, customer }) => ({
      customer,
      score: src.rankBy === "points" ? e.points : e.checkpoints,
      detail: [
        src.rankBy === "points" ? `${e.checkpoints} of ${total} checkpoints` : null,
        src.rankBy === "points" ? null : `${e.points.toLocaleString("en-IN")} pts`,
        e.finishedAt ? `finished ${fmtShort(e.finishedAt)}` : "not finished",
      ]
        .filter(Boolean)
        .join(" · "),
    }));
    const ranked = rankRows(b, scored, (i, id) =>
      b.display === "anonymous" ? anonymous(id) : (entries[i]?.e.player ?? nickname(id)),
    );
    return { standings: { asOf, scoreLabel: label, rows: ranked }, players: h.stats.participants };
  }

  if (src.kind === "challenges") {
    const all = demoChallenges(orgId).filter((c) => (c.stats.completions ?? 0) > 0);
    const chosen = src.challenges.length
      ? all.filter((c) => src.challenges.some((x) => x.id === c.id))
      : all;
    if (!chosen.length) return empty("Completed");
    const most = chosen.reduce(
      (a, c) => a + (c.repeat === "daily" ? 12 : c.repeat === "weekly" ? 4 : 1),
      0,
    );
    const pool = people
      .slice(0, Math.max(...chosen.map((c) => c.stats.started ?? 0)))
      .filter((p) => activeIn(b, p));
    const players = pool.length;
    if (!players) return empty("Completed");
    const scored = pool
      .map((p) => ({
        customer: { id: p.id, label: p.label },
        score: Math.max(1, Math.round(most * hash(p.id + b.id, 5) ** 1.6 * periodShare(b, p.id))),
      }))
      .sort((x, y) => y.score - x.score)
      .map((s) => ({ ...s, detail: s.score === 1 ? "1 completion" : `${s.score} completions` }));
    return {
      standings: { asOf, scoreLabel: "Completed", rows: rankRows(b, scored, nameFor(b)) },
      players,
    };
  }

  const scored = people
    .filter((p) => p.loyalty && p.loyalty.earned > 0 && activeIn(b, p))
    .map((p) => ({
      customer: { id: p.id, label: p.label },
      score: Math.round(p.loyalty!.earned * periodShare(b, p.id)),
      detail: `${p.loyalty!.tierName} tier`,
    }))
    .filter((s) => s.score > 0)
    .sort((x, y) => y.score - x.score);
  return {
    standings: { asOf, scoreLabel: "Points earned", rows: rankRows(b, scored, nameFor(b)) },
    players: scored.length,
  };
}

const nameFor = (b: Leaderboard) => (_: number, id: string) =>
  b.display === "anonymous" ? anonymous(id) : nickname(id);

function withStats(orgId: string, r: Row): Leaderboard {
  const b = structuredClone(r.b);
  if (b.status === "draft") b.stats.players = null;
  else if (r.frozen) b.stats.players = r.b.stats.players;
  else b.stats.players = compute(orgId, b).players;
  return b;
}

/* ---------- Reads ---------- */

export function demoLeaderboards(orgId: string): Leaderboard[] {
  return rows(orgId).map((r) => withStats(orgId, r));
}

export function demoLeaderboardById(orgId: string, id: string): Leaderboard | null {
  const r = rows(orgId).find((x) => x.b.id === id);
  return r ? withStats(orgId, r) : null;
}

export function demoStandings(orgId: string, id: string): LeaderboardStandings {
  const r = find(orgId, id);
  if (r.frozen) return structuredClone(r.frozen);
  if (r.b.status === "closed") {
    // Seeded closed boards: rank as of the close.
    const { standings, players } = compute(orgId, r.b);
    r.frozen = { ...standings, asOf: r.b.closedAt ?? standings.asOf };
    r.b.stats.players = players;
    return structuredClone(r.frozen);
  }
  return compute(orgId, r.b).standings;
}

/* ---------- Writes ---------- */

let last = DEMO_NOW;
const writeTime = () => iso((last = Math.max(last + 1000, DEMO_NOW)));
const target = (b: Leaderboard) => ({ type: "leaderboard", id: b.id, name: b.name });

function sourceFrom(orgId: string, i: LeaderboardInputParsed): LeaderboardSource {
  if (i.source === "hunt") {
    const h = demoHuntsSnapshot(orgId).find((x) => x.id === i.huntId);
    if (!h) throw new Error("That hunt no longer exists.");
    return { kind: "hunt", hunt: { id: h.id, name: h.name }, rankBy: i.rankBy };
  }
  if (i.source === "challenges") {
    const all = demoChallenges(orgId);
    const picked = i.challengeIds.map((id) => {
      const c = all.find((x) => x.id === id);
      if (!c) throw new Error("One of the chosen challenges no longer exists.");
      return { id: c.id, name: c.name };
    });
    return { kind: "challenges", challenges: picked };
  }
  return { kind: "loyalty" };
}

/** What a live board ranks can't change, or players would see the order jump for no reason. */
const rankingKey = (b: Pick<Leaderboard, "source" | "period" | "startsAt" | "endsAt">) =>
  JSON.stringify([
    b.source.kind,
    b.source.kind === "hunt" ? [b.source.hunt.id, b.source.rankBy] : null,
    b.source.kind === "challenges" ? b.source.challenges.map((c) => c.id).sort() : null,
    b.source.kind === "hunt" ? null : [b.period, b.startsAt, b.endsAt],
  ]);

export function saveDemoLeaderboard(
  orgId: string,
  i: LeaderboardInputParsed,
  id?: string,
): Leaderboard {
  const prev = id ? find(orgId, id) : null;
  if (prev?.b.status === "closed") throw new Error("This leaderboard is closed.");
  const rewards = demoState(orgId).rewards;
  const prizes = i.prizes.map((p) => {
    const r = rewards.find((x) => x.id === p.rewardId);
    if (!r) throw new Error("One of the prize rewards no longer exists.");
    return { fromRank: p.fromRank, toRank: p.toRank, reward: { id: r.id, name: r.name } };
  });
  const custom = i.source !== "hunt" && i.period === "custom";
  const b: Leaderboard = {
    id: prev?.b.id ?? `lb-${Date.now().toString(36)}`,
    name: i.name,
    description: i.description,
    status: prev?.b.status ?? "draft",
    source: sourceFrom(orgId, i),
    period: i.source === "hunt" ? "all_time" : i.period,
    startsAt: custom ? i.startsAt : null,
    endsAt: custom ? i.endsAt : null,
    size: i.size,
    visibility: i.visibility,
    display: i.display,
    prizes: prizes.sort((x, y) => x.fromRank - y.fromRank),
    stats: { players: null },
    closedAt: null,
    updatedAt: writeTime(),
  };
  if (prev?.b.status === "live" && rankingKey(b) !== rankingKey(prev.b))
    throw new Error(
      "This board is live, so what it ranks and its dates can’t change. Close it and create a new one.",
    );
  if (prev) prev.b = b;
  else rows(orgId).unshift({ b });
  recordDemoAudit(orgId, {
    action: prev ? "leaderboard.updated" : "leaderboard.created",
    category: "leaderboards",
    summary: `${prev ? "Updated" : "Created"} the leaderboard ${b.name}`,
    target: target(b),
  });
  return withStats(orgId, prev ?? rows(orgId)[0]);
}

export type LeaderboardAction = "publish" | "close" | "delete";

export function demoLeaderboardAction(orgId: string, id: string, action: LeaderboardAction) {
  const r = find(orgId, id);
  const b = r.b;
  const need = { publish: "draft", close: "live", delete: "draft" }[action];
  if (b.status !== need)
    throw new Error(
      action === "close"
        ? "Only a live board can be closed."
        : "Only a draft can be " + (action === "publish" ? "published." : "deleted."),
    );
  if (action === "delete") {
    rows(orgId).splice(rows(orgId).indexOf(r), 1);
    recordDemoAudit(orgId, {
      action: "leaderboard.deleted",
      category: "leaderboards",
      summary: `Deleted the draft leaderboard ${b.name}`,
      target: null,
    });
    return structuredClone(b);
  }
  if (action === "publish") {
    b.status = "live";
    b.updatedAt = writeTime();
  } else {
    const { standings, players } = compute(orgId, b);
    b.status = "closed";
    b.closedAt = b.updatedAt = writeTime();
    b.stats.players = players;
    r.frozen = { ...standings, asOf: b.closedAt };
  }
  recordDemoAudit(orgId, {
    action: `leaderboard.${action}`,
    category: "leaderboards",
    summary:
      action === "publish"
        ? `Published the leaderboard ${b.name}`
        : `Closed the leaderboard ${b.name} and froze its standings`,
    target: target(b),
  });
  return withStats(orgId, r);
}
