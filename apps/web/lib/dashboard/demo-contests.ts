/*
 * DEMO MODE — contests. Entrants are the demo customers, judges are demo team members and prizes
 * are demo rewards, so every link opens a real demo page. Photos aren't stored in demo mode.
 */
import type {
  Contest,
  ContestCriterion,
  ContestEntry,
  ContestInputParsed,
  ContestKind,
  ContestPrize,
  ContestScore,
  ContestStatus,
  ModerationInput,
  ScoreInputParsed,
} from "./contracts";
import { demoCustomers } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { demoTeam } from "./demo-team";
import { demoState } from "./reward-queries";

const DAY = 86_400_000;
const YOU = "m-you";
const iso = (t: number) => new Date(t).toISOString();
const ymd = (t: number) => iso(t).slice(0, 10);
export const DEMO_TODAY = ymd(DEMO_NOW);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Row {
  contest: Omit<Contest, "stats" | "fullyScored">;
  entries: ContestEntry[];
}

/* ---------- Seed ---------- */

const PHOTO_TITLES = [
  ["Lanterns over Market Lane", "Shot from the bookshop balcony just after sunset."],
  ["Chai at the counter", "The tea stall's first pour of the morning."],
  ["The parade turns the corner", "Drummers leading the lantern parade past the bus stand."],
  ["Spice stacks", "Colours at the Spice Market stall, festival day two."],
  ["Kids and the clue board", "Three cousins working out the history quiz."],
  ["Rain on the bunting", "A quick shower before the evening crowd."],
  ["Night market glow", "Long exposure of the stalls from across the road."],
  ["Grandma's first selfie", "She found every checkpoint before we did."],
  ["Café window reflections", "The parade reflected in Corner Café's glass."],
  ["Hands that made the lanterns", "The paper-lantern workshop behind the library."],
  ["Last bus home", "Festival lights on the way out of town."],
  ["Marigold rangoli", "Outside Hilltop Books on opening morning."],
  ["Stamp collector", "My passport after the treasure hunt."],
  ["The drummer's break", "Tea and a breather between sets."],
  ["Blue hour on the hill", "Looking down at the town square."],
  ["Queue for the tote bags", "Everyone wanted one."],
] as const;

const CREATIVE_TITLES = [
  ["Peacock lantern", "Bamboo frame, tissue paper, a tea-light inside. Sketch and notes attached."],
  ["Coffee-bean star", "A star lantern patterned with stencilled coffee beans."],
  ["Hill and river", "A cylinder lantern showing the walk from the hill to the river."],
  ["Folded paper moon", "Origami moon, no glue, one sheet."],
  ["Market lights", "Recycled spice tins punched with holes so the light comes through."],
  ["Elephant parade", "A row of small elephants that turn in the warm air."],
] as const;

const REJECT_REASONS = [
  "Photo isn't from this year's festival (it was posted online in 2023).",
  "Shows a child's face clearly without a parent's consent form.",
];

function scoreFor(
  judgeId: string,
  judgeName: string,
  criteria: ContestCriterion[],
  base: number,
  rand: () => number,
  at: number,
): ContestScore {
  const scores: Record<string, number> = {};
  for (const c of criteria)
    scores[c.id] = Math.max(2, Math.min(10, Math.round(base + (rand() - 0.5) * 3)));
  return { judge: { id: judgeId, name: judgeName }, scores, note: "", at: iso(at) };
}

function makeEntries(
  orgId: string,
  contestId: string,
  kind: ContestKind,
  plan: {
    count: number;
    pending: number;
    rejected: number;
    firstAt: number;
    lastAt: number;
    judges: { id: string; name: string; scores: number }[];
    criteria: ContestCriterion[];
    scoredFrom: number;
  },
  seed: number,
): ContestEntry[] {
  const rand = rng(seed);
  const people = demoCustomers(orgId);
  const titles = kind === "photo" ? PHOTO_TITLES : CREATIVE_TITLES;
  const out: ContestEntry[] = [];
  for (let i = 0; i < plan.count; i++) {
    const who = people[(i * 7 + seed) % Math.max(1, people.length)];
    const [title, caption] = titles[i % titles.length];
    const submittedAt =
      plan.firstAt + Math.floor(((plan.lastAt - plan.firstAt) * (i + rand() * 0.8)) / plan.count);
    const moderation =
      i >= plan.count - plan.pending ? "pending" : i < plan.rejected ? "rejected" : "approved";
    const quality = 4 + rand() * 5;
    let approvedIndex = 0;
    if (moderation === "approved")
      approvedIndex = out.filter((e) => e.moderation === "approved").length;
    out.push({
      id: `${contestId}-e${i + 1}`,
      contestId,
      customer: who ? { id: who.id, label: who.label } : null,
      title,
      caption,
      photoUrl: null,
      submittedAt: iso(submittedAt),
      moderation,
      rejectReason: moderation === "rejected" ? REJECT_REASONS[i % REJECT_REASONS.length] : null,
      scores:
        moderation === "approved"
          ? plan.judges
              .filter((j) => approvedIndex < j.scores)
              .map((j) =>
                scoreFor(
                  j.id,
                  j.name,
                  plan.criteria,
                  quality,
                  rand,
                  plan.scoredFrom + approvedIndex * 3_600_000,
                ),
              )
          : [],
      total: null,
      rank: null,
    });
  }
  return out;
}

const criteria = (
  ...rows: [id: string, name: string, description: string, weight: number][]
): ContestCriterion[] =>
  rows.map(([id, name, description, weight]) => ({ id, name, description, weight }));

function seed(orgId: string): Row[] {
  const team = demoTeam(orgId).members;
  const name = (id: string) => team.find((m) => m.id === id)?.name ?? id;
  const judge = (id: string) => ({ id, name: name(id), isYou: id === YOU, scored: 0 });
  const rewards = demoState(orgId).rewards;
  const prize = (rank: number, rewardId: string | null, label = ""): ContestPrize => {
    const r = rewardId ? rewards.find((x) => x.id === rewardId) : null;
    return { rank, reward: r ? { id: r.id, name: r.name } : null, label };
  };
  const day = (d: number) => DEMO_NOW + d * DAY;

  if (orgId === "demo-festival") {
    const photoCriteria = criteria(
      ["k-story", "Festival spirit", "Does it capture what the festival feels like?", 40],
      ["k-craft", "Composition", "Framing, light and focus", 35],
      ["k-orig", "Originality", "A view we haven't seen a hundred times", 25],
    );
    const lanternCriteria = criteria(
      ["k-design", "Design", "How it looks lit and unlit", 50],
      ["k-make", "Can it be made?", "Could volunteers build 20 of them?", 30],
      ["k-local", "Local story", "Draws on the town and its people", 20],
    );
    const frames = {
      id: "ct-frames",
      name: "Festival in Frames",
      kind: "photo" as const,
      description:
        "Share your best photo from this year's festival. Winners are shown on the big screen at the closing night.",
      rules:
        "Photos must be taken at this year's festival and be your own work. One entry per person. Get permission from anyone clearly shown, and a parent's consent for children.",
      status: "judging" as ContestStatus,
      entryOpensAt: ymd(day(-17)),
      entryClosesAt: ymd(day(-2)),
      judgingEndsAt: ymd(day(5)),
      maxEntriesPerPerson: 1,
      criteria: photoCriteria,
      judges: [judge(YOU), judge("m-hari"), judge("m-lakshmi")],
      prizes: [
        prize(1, "r-priority"),
        prize(2, "r-tote"),
        prize(3, null, "Certificate and a feature on the festival page"),
      ],
      resultsPublishedAt: null,
      updatedAt: iso(day(-18)),
    };
    const lantern = {
      id: "ct-lantern",
      name: "Lantern design challenge",
      kind: "creative" as const,
      description:
        "Design a lantern for next year's parade. The winning design is built by volunteers and leads the parade.",
      rules:
        "Send a sketch and a short description of materials. Up to 2 designs per person. Designs must be original.",
      status: "open" as ContestStatus,
      entryOpensAt: ymd(day(-6)),
      entryClosesAt: ymd(day(13)),
      judgingEndsAt: ymd(day(20)),
      maxEntriesPerPerson: 2,
      criteria: lanternCriteria,
      judges: [judge("m-vivek"), judge("m-hari")],
      prizes: [prize(1, null, "Your lantern leads the parade"), prize(2, "r-tote")],
      resultsPublishedAt: null,
      updatedAt: iso(day(-8)),
    };
    const recipe = {
      id: "ct-recipe",
      name: "Festival kitchen recipe",
      kind: "creative" as const,
      description: "Your family's festival-day recipe, with a photo of the finished dish.",
      rules: "",
      status: "draft" as ContestStatus,
      entryOpensAt: ymd(day(8)),
      entryClosesAt: ymd(day(21)),
      judgingEndsAt: ymd(day(29)),
      maxEntriesPerPerson: 1,
      criteria: criteria(["k-taste", "Would we cook it?", "Clear, doable, tempting", 100]),
      judges: [judge("m-lakshmi")],
      prizes: [prize(1, "r-coffee")],
      resultsPublishedAt: null,
      updatedAt: iso(day(-1)),
    };
    const monsoon = {
      id: "ct-monsoon",
      name: "Monsoon street photos",
      kind: "photo" as const,
      description: "The town in the rain, before the festival season.",
      rules: "One photo per person, taken in town this monsoon.",
      status: "published" as ContestStatus,
      entryOpensAt: "2026-08-01",
      entryClosesAt: "2026-08-20",
      judgingEndsAt: "2026-08-31",
      maxEntriesPerPerson: 1,
      criteria: criteria(
        ["k-mood", "Mood", "Does it feel like the monsoon?", 60],
        ["k-craft", "Composition", "Framing, light and focus", 40],
      ),
      judges: [judge("m-hari"), judge("m-vivek")],
      prizes: [prize(1, "r-tote"), prize(2, null, "Certificate")],
      resultsPublishedAt: "2026-09-02T10:00:00.000Z",
      updatedAt: "2026-09-02T10:00:00.000Z",
    };
    return [
      {
        contest: frames,
        entries: makeEntries(
          orgId,
          frames.id,
          "photo",
          {
            count: 16,
            pending: 2,
            rejected: 2,
            firstAt: day(-17),
            lastAt: day(-2),
            criteria: photoCriteria,
            scoredFrom: day(-2),
            judges: [
              { id: "m-hari", name: name("m-hari"), scores: 99 },
              { id: "m-lakshmi", name: name("m-lakshmi"), scores: 99 },
              { id: YOU, name: name(YOU), scores: 7 },
            ],
          },
          11,
        ),
      },
      {
        contest: lantern,
        entries: makeEntries(
          orgId,
          lantern.id,
          "creative",
          {
            count: 6,
            pending: 3,
            rejected: 0,
            firstAt: day(-6),
            lastAt: day(-0.2),
            criteria: lanternCriteria,
            scoredFrom: day(-1),
            judges: [{ id: "m-hari", name: name("m-hari"), scores: 1 }],
          },
          23,
        ),
      },
      { contest: recipe, entries: [] },
      {
        contest: monsoon,
        entries: makeEntries(
          orgId,
          monsoon.id,
          "photo",
          {
            count: 9,
            pending: 0,
            rejected: 0,
            firstAt: Date.parse("2026-08-01"),
            lastAt: Date.parse("2026-08-20"),
            criteria: monsoon.criteria,
            scoredFrom: Date.parse("2026-08-22"),
            judges: [
              { id: "m-hari", name: name("m-hari"), scores: 99 },
              { id: "m-vivek", name: name("m-vivek"), scores: 99 },
            ],
          },
          37,
        ).map((e, i) => ({ ...e, title: PHOTO_TITLES[(i + 5) % PHOTO_TITLES.length][0] })),
      },
    ];
  }

  if (orgId === "demo-retail") {
    return [
      {
        contest: {
          id: "ct-haul",
          name: "Show us your haul",
          kind: "photo",
          description: "A photo of your favourite find from either store.",
          rules: "One photo per person. Products must be bought from us this month.",
          status: "draft",
          entryOpensAt: ymd(day(3)),
          entryClosesAt: ymd(day(24)),
          judgingEndsAt: ymd(day(31)),
          maxEntriesPerPerson: 1,
          criteria: criteria(
            ["k-fun", "Fun", "Makes us smile", 50],
            ["k-craft", "Photo", "Clear and well framed", 50],
          ),
          judges: [judge(YOU), judge("m-priya")],
          prizes: [prize(1, "r-members"), prize(2, "r-bag")],
          resultsPublishedAt: null,
          updatedAt: iso(day(-3)),
        },
        entries: [],
      },
    ];
  }
  return [];
}

/* ---------- State and derived values ---------- */

const store: Record<string, Row[]> = {};
const rows = (orgId: string) => (store[orgId] ??= seed(orgId));

function judgeTotal(s: ContestScore, criteria: ContestCriterion[]) {
  return criteria.reduce((a, c) => a + ((s.scores[c.id] ?? 0) / 10) * c.weight, 0);
}

/** Totals and provisional ranks. Ties go to the earlier entry. */
function rank(row: Row): ContestEntry[] {
  const { criteria } = row.contest;
  const judgeIds = new Set(row.contest.judges.map((j) => j.id));
  const withTotals = row.entries.map((e) => {
    const counted = e.scores.filter((s) => judgeIds.has(s.judge.id));
    const total =
      e.moderation === "approved" && counted.length
        ? Math.round(
            (counted.reduce((a, s) => a + judgeTotal(s, criteria), 0) / counted.length) * 10,
          ) / 10
        : null;
    return { ...e, total, rank: null as number | null };
  });
  const ranked = withTotals
    .filter((e) => e.total !== null)
    .sort((a, b) => b.total! - a.total! || a.submittedAt.localeCompare(b.submittedAt));
  ranked.forEach((e, i) => (e.rank = i + 1));
  return withTotals;
}

function summarise(row: Row): Contest {
  const judgeIds = row.contest.judges.map((j) => j.id);
  const approved = row.entries.filter((e) => e.moderation === "approved");
  const c = structuredClone(row.contest);
  for (const j of c.judges)
    j.scored = approved.filter((e) => e.scores.some((s) => s.judge.id === j.id)).length;
  return {
    ...c,
    stats: {
      entries: row.entries.length,
      pending: row.entries.filter((e) => e.moderation === "pending").length,
      approved: approved.length,
      rejected: row.entries.filter((e) => e.moderation === "rejected").length,
    },
    fullyScored: approved.filter((e) =>
      judgeIds.every((j) => e.scores.some((s) => s.judge.id === j)),
    ).length,
  };
}

function find(orgId: string, id: string) {
  const row = rows(orgId).find((r) => r.contest.id === id);
  if (!row) throw new Error("That contest no longer exists.");
  return row;
}

/* ---------- Reads ---------- */

export function demoContests(orgId: string): Contest[] {
  return rows(orgId).map(summarise);
}

export function demoContest(orgId: string, id: string): Contest | null {
  const row = rows(orgId).find((r) => r.contest.id === id);
  return row ? summarise(row) : null;
}

export function demoContestEntries(orgId: string, id: string): ContestEntry[] {
  return structuredClone(rank(find(orgId, id)));
}

/* ---------- Writes ---------- */

let last = DEMO_NOW;
const writeTime = () => iso((last = Math.max(last + 1000, DEMO_NOW)));
const target = (c: { id: string; name: string }) => ({ type: "contest", id: c.id, name: c.name });

function build(orgId: string, i: ContestInputParsed, prev?: Row["contest"]): Row["contest"] {
  const team = demoTeam(orgId).members;
  const rewards = demoState(orgId).rewards;
  return {
    id: prev?.id ?? `ct-${Date.now().toString(36)}`,
    name: i.name,
    kind: i.kind,
    description: i.description,
    rules: i.rules,
    status: prev?.status ?? "draft",
    entryOpensAt: i.entryOpensAt,
    entryClosesAt: i.entryClosesAt,
    judgingEndsAt: i.judgingEndsAt,
    maxEntriesPerPerson: i.maxEntriesPerPerson,
    criteria: i.criteria.map((c, n) => ({
      id: c.id ?? `k-${Date.now().toString(36)}-${n}`,
      name: c.name,
      description: c.description,
      weight: c.weight,
    })),
    judges: i.judgeIds.map((id) => {
      const m = team.find((x) => x.id === id);
      if (!m || m.status !== "active") throw new Error("One of the judges isn’t an active member.");
      return { id, name: m.name, isYou: id === YOU, scored: 0 };
    }),
    prizes: i.prizes.map((p, n) => {
      const r = p.rewardId ? rewards.find((x) => x.id === p.rewardId) : null;
      if (p.rewardId && !r) throw new Error("One of the prize rewards no longer exists.");
      return { rank: n + 1, reward: r ? { id: r.id, name: r.name } : null, label: p.label };
    }),
    resultsPublishedAt: null,
    updatedAt: writeTime(),
  };
}

export function saveDemoContest(orgId: string, input: ContestInputParsed, id?: string): Contest {
  if (!id) {
    const row: Row = { contest: build(orgId, input), entries: [] };
    rows(orgId).unshift(row);
    recordDemoAudit(orgId, {
      action: "contest.created",
      category: "contests",
      summary: `Created the contest ${row.contest.name}`,
      target: target(row.contest),
    });
    return summarise(row);
  }
  const row = find(orgId, id);
  if (row.contest.status !== "draft" && row.contest.status !== "scheduled")
    throw new Error("Entries have opened, so the contest can’t be changed any more.");
  row.contest = build(orgId, input, row.contest);
  recordDemoAudit(orgId, {
    action: "contest.updated",
    category: "contests",
    summary: `Updated the contest ${row.contest.name}`,
    target: target(row.contest),
  });
  return summarise(row);
}

export type ContestAction = "publish" | "close_entries" | "publish_results";

export function demoContestAction(orgId: string, id: string, action: ContestAction): Contest {
  const row = find(orgId, id);
  const c = row.contest;
  const s = summarise(row);
  if (action === "publish") {
    if (c.status !== "draft") throw new Error("Only a draft can be published.");
    if (c.entryClosesAt < DEMO_TODAY)
      throw new Error("The entry dates are in the past. Edit them first.");
    c.status = c.entryOpensAt > DEMO_TODAY ? "scheduled" : "open";
  } else if (action === "close_entries") {
    if (c.status !== "open") throw new Error("Entries aren’t open.");
    c.status = "judging";
  } else {
    if (c.status !== "judging")
      throw new Error("Results can be published once entries have closed.");
    if (s.stats.pending) throw new Error(`${s.stats.pending} entries still need moderating.`);
    if (!s.stats.approved) throw new Error("There are no approved entries to award.");
    if (s.fullyScored < s.stats.approved)
      throw new Error(
        `${s.stats.approved - s.fullyScored} entries haven’t been scored by every judge yet.`,
      );
    c.status = "published";
    c.resultsPublishedAt = writeTime();
  }
  c.updatedAt = writeTime();
  const what = {
    publish: c.status === "open" ? "Opened entries for" : "Scheduled",
    close_entries: "Closed entries for",
    publish_results: "Published the results of",
  }[action];
  recordDemoAudit(orgId, {
    action: `contest.${action}`,
    category: "contests",
    summary: `${what} ${c.name}`,
    target: target(c),
  });
  return summarise(row);
}

export function moderateDemoEntry(
  orgId: string,
  contestId: string,
  entryId: string,
  input: ModerationInput,
): ContestEntry {
  const row = find(orgId, contestId);
  if (row.contest.status === "published") throw new Error("Results are already published.");
  const e = row.entries.find((x) => x.id === entryId);
  if (!e) throw new Error("That entry no longer exists.");
  if (e.moderation !== "pending") throw new Error("Someone has already moderated this entry.");
  e.moderation = input.decision;
  e.rejectReason = input.decision === "rejected" ? input.reason.trim() : null;
  recordDemoAudit(orgId, {
    action: input.decision === "approved" ? "contest.entry_approved" : "contest.entry_rejected",
    category: "contests",
    summary: `${input.decision === "approved" ? "Approved" : "Rejected"} “${e.title}” in ${row.contest.name}`,
    target: target(row.contest),
  });
  return structuredClone(rank(row).find((x) => x.id === entryId)!);
}

export function scoreDemoEntry(
  orgId: string,
  contestId: string,
  entryId: string,
  input: ScoreInputParsed,
): ContestEntry {
  const row = find(orgId, contestId);
  const c = row.contest;
  if (!c.judges.some((j) => j.id === YOU)) throw new Error("You aren’t a judge for this contest.");
  if (c.status !== "open" && c.status !== "judging")
    throw new Error(
      c.status === "published" ? "Results are published." : "Entries aren’t open yet.",
    );
  const e = row.entries.find((x) => x.id === entryId);
  if (!e || e.moderation !== "approved") throw new Error("Only approved entries can be scored.");
  for (const k of c.criteria)
    if (!(k.id in input.scores)) throw new Error(`Give a score for ${k.name}.`);
  const team = demoTeam(orgId).members;
  const mine: ContestScore = {
    judge: { id: YOU, name: team.find((m) => m.id === YOU)?.name ?? "You" },
    scores: Object.fromEntries(c.criteria.map((k) => [k.id, input.scores[k.id]])),
    note: input.note.trim(),
    at: writeTime(),
  };
  const had = e.scores.some((s) => s.judge.id === YOU);
  e.scores = [...e.scores.filter((s) => s.judge.id !== YOU), mine];
  recordDemoAudit(orgId, {
    action: had ? "contest.score_changed" : "contest.scored",
    category: "contests",
    summary: `${had ? "Changed their score for" : "Scored"} “${e.title}” in ${c.name}`,
    target: target(c),
  });
  return structuredClone(rank(row).find((x) => x.id === entryId)!);
}
