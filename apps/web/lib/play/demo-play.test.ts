import { beforeEach, describe, expect, it } from "vitest";
import { decideDemoVisit } from "@/lib/dashboard/demo-counter";
import {
  claimDemoReward,
  demoCheckpointCode,
  demoHints,
  demoPlayCampaign,
  demoPlayer,
  demoStandingsFor,
  isDemoSlug,
  joinDemo,
  leaveDemo,
  verifyDemo,
} from "./demo-play";

/*
 * The demo game's rules mirror what the API will enforce. Town Treasure Hunt (demo-festival):
 * any order, 4 of 5 checkpoints finish it (+200 bonus), the reward unlocks at 4.
 *   cp-1 rotating QR 100 · cp-2 staff confirm 100 · cp-3 quiz 50 · cp-4 receipt 150 · cp-5 QR 100
 * Mall trail (demo-retail) is scheduled, so it can't be joined yet.
 */
const TOWN = "demo-town-treasure-hunt";
const ORG = "demo-festival";
const join = (nickname = "Test Player") =>
  joinDemo(TOWN, { nickname, acceptRules: true, offers: false });
const code = (checkpointId: string, value: string) =>
  verifyDemo(TOWN, { checkpointId, method: "code", value });

beforeEach(() => leaveDemo(TOWN));

describe("demo game", () => {
  it("only slugs starting with demo- are demo games", () => {
    expect(isDemoSlug(TOWN)).toBe(true);
    expect(isDemoSlug("bathery-fest-2027")).toBe(false);
  });

  it("an unknown game says so", () => {
    expect(() => demoPlayCampaign("demo-nope")).toThrow(/no game at this address/);
  });

  it("shows the campaign without answers", () => {
    const g = demoPlayCampaign(TOWN);
    expect(g).toMatchObject({ status: "active", order: "any", required: 4, completionBonus: 200 });
    expect(g.checkpoints.map((c) => c.number)).toEqual([1, 2, 3, 4, 5]);
    expect(JSON.stringify(g)).not.toContain("1987");
    expect(g.checkpoints.find((c) => c.id === "cp-3")?.question).toMatch(/first town festival/);
  });

  it("a scheduled game can't be joined", () => {
    expect(() =>
      joinDemo("demo-mall-trail", { nickname: "Early", acceptRules: true, offers: false }),
    ).toThrow(/isn’t open/);
  });
});

describe("joining", () => {
  it("starts with nothing found", () => {
    expect(demoPlayer(TOWN)).toBeNull();
    const me = join("  Asha  ");
    expect(me).toMatchObject({ nickname: "Asha", points: 0, found: [], claim: null });
    expect(demoPlayer(TOWN)?.nickname).toBe("Asha");
  });

  it("refuses a nickname already on the leaderboard, ignoring case", () => {
    const taken = demoStandingsFor(TOWN)[0]!.player;
    expect(() => join(taken.toUpperCase())).toThrow(/already uses that nickname/);
  });

  it("you must join before verifying or claiming", () => {
    expect(() => code("cp-1", "X")).toThrow(/Join the game first/);
    expect(() => claimDemoReward(TOWN)).toThrow(/Join the game first/);
  });
});

describe("verifying checkpoints", () => {
  beforeEach(() => void join());

  it("accepts the poster code, ignoring case, spaces and dashes", () => {
    const c = demoCheckpointCode("cp-1");
    const messy = `${c.slice(0, 3).toLowerCase()} - ${c.slice(3)}`;
    expect(code("cp-1", messy)).toEqual({
      outcome: "found",
      message: "Café counter found!",
      points: 100,
    });
    expect(demoPlayer(TOWN)?.points).toBe(100);
  });

  it("a wrong code earns nothing", () => {
    expect(code("cp-1", "WRONG1")).toMatchObject({ outcome: "wrong", points: 0 });
    expect(demoPlayer(TOWN)?.found).toEqual([]);
  });

  it("checks quiz answers ignoring case and surrounding spaces", () => {
    expect(
      verifyDemo(TOWN, { checkpointId: "cp-3", method: "answer", value: " 1986" }).outcome,
    ).toBe("wrong");
    expect(
      verifyDemo(TOWN, { checkpointId: "cp-3", method: "answer", value: " 1987 " }),
    ).toMatchObject({ outcome: "found", points: 50 });
  });

  it("finding the same checkpoint twice scores once", () => {
    code("cp-1", demoCheckpointCode("cp-1"));
    expect(code("cp-1", demoCheckpointCode("cp-1"))).toMatchObject({ outcome: "found", points: 0 });
    expect(demoPlayer(TOWN)?.points).toBe(100);
  });

  it("a staff checkpoint can't be solved with a code", () => {
    expect(() => code("cp-2", "ANYTHING")).toThrow(/Ask the staff/);
  });

  it("rejects a checkpoint from another game", () => {
    expect(() => code("cp-99", "X")).toThrow(/isn’t part of this game/);
  });

  it("staff confirmation waits for the Counter, then awards the points", () => {
    const r = verifyDemo(TOWN, { checkpointId: "cp-2", method: "staff" });
    expect(r.outcome).toBe("waiting");
    const pending = demoPlayer(TOWN)!.pending[0]!;
    expect(pending).toMatchObject({ checkpointId: "cp-2", status: "pending" });
    expect(r.message).toContain(pending.code);

    decideDemoVisit(ORG, pending.requestId, "confirmed", null);
    const me = demoPlayer(TOWN)!;
    expect(me.pending).toEqual([]);
    expect(me.found.map((f) => f.checkpointId)).toEqual(["cp-2"]);
    expect(me.points).toBe(100);
  });

  it("a rejected staff request shows the reason and awards nothing", () => {
    verifyDemo(TOWN, { checkpointId: "cp-4", method: "staff" });
    const pending = demoPlayer(TOWN)!.pending[0]!;
    decideDemoVisit(ORG, pending.requestId, "rejected", "No receipt shown");
    const me = demoPlayer(TOWN)!;
    expect(me.pending[0]).toMatchObject({ status: "rejected", reason: "No receipt shown" });
    expect(me.points).toBe(0);
  });

  it("staff confirmation only works on staff checkpoints", () => {
    expect(() => verifyDemo(TOWN, { checkpointId: "cp-1", method: "staff" })).toThrow(
      /doesn’t use staff confirmation/,
    );
  });
});

describe("finishing and the reward", () => {
  beforeEach(() => void join());

  const findFourOnline = () => {
    code("cp-1", demoCheckpointCode("cp-1"));
    code("cp-5", demoCheckpointCode("cp-5"));
    verifyDemo(TOWN, { checkpointId: "cp-3", method: "answer", value: "1987" });
    verifyDemo(TOWN, { checkpointId: "cp-2", method: "staff" });
    decideDemoVisit(ORG, demoPlayer(TOWN)!.pending[0]!.requestId, "confirmed", null);
  };

  it("the reward stays locked until enough checkpoints are found", () => {
    code("cp-1", demoCheckpointCode("cp-1"));
    expect(() => claimDemoReward(TOWN)).toThrow(/Find 4 checkpoints/);
  });

  it("finding the required number adds the completion bonus once", () => {
    findFourOnline();
    const me = demoPlayer(TOWN)!;
    expect(me.found).toHaveLength(4);
    expect(me.finishedAt).not.toBeNull();
    expect(me.points).toBe(100 + 100 + 50 + 100 + 200);

    verifyDemo(TOWN, { checkpointId: "cp-4", method: "staff" });
    decideDemoVisit(ORG, demoPlayer(TOWN)!.pending.at(-1)!.requestId, "confirmed", null);
    expect(demoPlayer(TOWN)!.points).toBe(550 + 150);
  });

  it("claiming gives one pickup code, and claiming again returns the same one", () => {
    findFourOnline();
    const first = claimDemoReward(TOWN).claim!;
    expect(first.status).toBe("ready");
    expect(first.pickupCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(claimDemoReward(TOWN).claim).toEqual(first);
  });
});

describe("leaderboard", () => {
  it("ranks the player among the others by points", () => {
    join("Ranked");
    code("cp-1", demoCheckpointCode("cp-1"));
    const rows = demoStandingsFor(TOWN);
    const me = rows.find((r) => r.you)!;
    expect(me).toMatchObject({ player: "Ranked", points: 100 });
    expect(rows.map((r) => r.rank)).toEqual(rows.map((_, i) => i + 1));
    expect([...rows].sort((a, b) => b.points - a.points).map((r) => r.points)).toEqual(
      rows.map((r) => r.points),
    );
    expect(demoPlayer(TOWN)!.rank).toBe(me.rank);
  });
});

describe("demo hints", () => {
  it("give the poster code or answer for each checkpoint", () => {
    const hints = Object.fromEntries(demoHints(TOWN).map((h) => [h.checkpointId, h.hint]));
    expect(hints["cp-1"]).toBe(`Poster code: ${demoCheckpointCode("cp-1")}`);
    expect(hints["cp-3"]).toBe("Answer: 1987");
    expect(hints["cp-2"]).toMatch(/Counter page/);
  });

  it("poster codes are stable and differ between checkpoints", () => {
    expect(demoCheckpointCode("cp-1")).toBe(demoCheckpointCode("cp-1"));
    expect(demoCheckpointCode("cp-1")).not.toBe(demoCheckpointCode("cp-5"));
  });
});
