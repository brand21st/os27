import { describe, expect, it } from "vitest";
import {
  advanceRun,
  CONTEST_ENTERED_EVENT,
  CONTEST_RESULT_EVENT,
  contestPorts,
  defaultRegistry,
  type FlowEvent,
  type FlowGraph,
  type FlowNode,
  initialRunState,
  journeyView,
  OTP_CHECKED_EVENT,
  type ParticipantFacts,
  placingForPort,
  publicContest,
  publicOtp,
  publicReferral,
  REFERRAL_JOINED_EVENT,
  type RunState,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-17T10:00:00Z");
const CLOSES = "2026-12-20T18:00:00.000Z";
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const CUSTOMER = "00000000-0000-4000-8000-000000000001";

const facts: ParticipantFacts = {
  customerId: CUSTOMER,
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
};
let seq = 0;
const ev = (type: string, metadata: Record<string, unknown> = {}): FlowEvent => ({
  id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
  type,
  occurredAt: NOW.toISOString(),
  campaignId: CAMPAIGN,
  customerId: CUSTOMER,
  locationId: null,
  metadata,
});

const node = (id: string, type: string, config: Record<string, unknown> = {}): FlowNode => ({
  id,
  type,
  typeVersion: 1,
  position: { x: 0, y: 0 },
  config: {
    ...(structuredClone(defaultRegistry.live(type)!.defaults) as Record<string, unknown>),
    ...config,
  },
});

/** trigger → step; the step's first port → done, the others → other. */
function graph(step: FlowNode): FlowGraph {
  const def = defaultRegistry.live(step.type)!;
  const ports = def.ports(def.schema.parse(step.config) as never);
  return {
    schemaVersion: 1,
    nodes: [
      node("start", "trigger.customer_registered"),
      { ...step, position: { x: 0, y: 1 } },
      { ...node("done", "end.completed"), position: { x: 0, y: 2 } },
      { ...node("other", "end.failed", { reason: "" }), position: { x: 0, y: 3 } },
    ],
    edges: [
      { id: "e0", source: "start", sourcePort: "out", target: step.id },
      ...ports.map((p, i) => ({
        id: `e${i + 1}`,
        source: step.id,
        sourcePort: p.id,
        target: i === 0 ? "done" : "other",
      })),
    ],
  };
}

const start = (g: FlowGraph, at = NOW) =>
  advanceRun(
    g,
    initialRunState(),
    { kind: "start", event: ev("participation.created") },
    facts,
    at,
  );
const send = (g: FlowGraph, state: RunState, e: FlowEvent) =>
  advanceRun(g, state, { kind: "event", event: e }, facts, NOW);
const portTaken = (r: ReturnType<typeof start>, id: string) =>
  r.steps.find((s) => s.nodeId === id && s.port)?.port;

describe("phase 13: WhatsApp OTP, contests and referrals", () => {
  it("makes the last three steps live, leaving nothing planned", () => {
    for (const t of ["customer.whatsapp_otp", "engagement.contest", "engagement.referral"]) {
      expect(defaultRegistry.live(t), t).toBeTruthy();
    }
    expect(defaultRegistry.all().filter((d) => d.availability === "planned")).toEqual([]);
    const types = defaultRegistry.eventTypes();
    for (const e of [
      OTP_CHECKED_EVENT,
      CONTEST_ENTERED_EVENT,
      CONTEST_RESULT_EVENT,
      REFERRAL_JOINED_EVENT,
    ]) {
      expect(types.has(e), e).toBe(true);
    }
  });

  describe("WhatsApp OTP", () => {
    it("waits for the code check and takes its port", () => {
      const g = graph(node("otp", "customer.whatsapp_otp"));
      const r = start(g);
      expect(r.state.status).toBe("waiting");
      expect(r.state.wait).toMatchObject({ kind: "event", eventTypes: [OTP_CHECKED_EVENT] });
      expect(
        send(g, r.state, ev(OTP_CHECKED_EVENT, { nodeId: "other", port: "verified" })).state.status,
      ).toBe("waiting");
      const ok = send(g, r.state, ev(OTP_CHECKED_EVENT, { nodeId: "otp", port: "verified" }));
      expect(portTaken(ok, "otp")).toBe("verified");
      const bad = send(g, r.state, ev(OTP_CHECKED_EVENT, { nodeId: "otp", port: "failed" }));
      expect(portTaken(bad, "otp")).toBe("failed");
      // "Didn't verify" only comes from the timer.
      const forged = send(g, r.state, ev(OTP_CHECKED_EVENT, { nodeId: "otp", port: "no_answer" }));
      expect(forged.state.status).toBe("waiting");
      const late = advanceRun(g, r.state, { kind: "timer" }, facts, new Date("2027-01-30T00:00Z"));
      expect(portTaken(late, "otp")).toBe("no_answer");
    });

    it("checks its settings and shows participants no template", () => {
      const def = defaultRegistry.live("customer.whatsapp_otp")!;
      const bad = def.schema.safeParse({
        ...(def.defaults as Record<string, unknown>),
        template: "Bad Name",
        maxAttempts: 1,
      });
      expect(bad.success).toBe(false);
      const otp = publicOtp(node("otp", "customer.whatsapp_otp"))!;
      expect(otp).toEqual({
        nodeId: "otp",
        title: "Verify your WhatsApp number",
        intro: "We'll send a 6-digit code to your WhatsApp.",
        expiryMinutes: 10,
      });
      expect(JSON.stringify(otp)).not.toContain("verification_code");
    });
  });

  describe("contest", () => {
    const contest = () => node("ct", "engagement.contest", { closesAt: CLOSES });

    it("needs a closing time and has a path per placing", () => {
      const g = graph(node("ct", "engagement.contest"));
      const issues = validateFlow(g, { forPublish: true }).issues.filter(
        (i) => i.level === "error",
      );
      expect(issues.map((i) => i.message)).toContain("Choose when entries close.");
      expect(validateFlow(graph(contest()), { forPublish: true }).ok).toBe(true);
      expect(contestPorts({ placings: ["Winner", "Runner-up"] }).map((p) => p.id)).toEqual([
        "place1",
        "place2",
        "not_placed",
        "no_entry",
      ]);
      const def = defaultRegistry.live("engagement.contest")!;
      expect(
        def.schema.safeParse({
          ...(def.defaults as Record<string, unknown>),
          closesAt: CLOSES,
          placings: ["A", "a"],
        }).success,
      ).toBe(false);
      expect(placingForPort(contest(), "place2")).toBe("Runner-up");
      expect(placingForPort(contest(), "not_placed")).toBeNull();
    });

    it("takes the entry, then waits for the announced result", () => {
      const g = graph(contest());
      const r = start(g);
      expect(r.state.wait).toMatchObject({
        kind: "event",
        eventTypes: [CONTEST_ENTERED_EVENT],
        timeoutAt: CLOSES,
      });
      // A result before an entry is ignored.
      const early = send(g, r.state, ev(CONTEST_RESULT_EVENT, { nodeId: "ct", port: "place1" }));
      expect(early.state.status).toBe("waiting");
      const entered = send(g, r.state, ev(CONTEST_ENTERED_EVENT, { nodeId: "ct" }));
      expect(entered.state.wait).toMatchObject({
        kind: "event",
        eventTypes: [CONTEST_RESULT_EVENT],
        timeoutAt: "2027-01-03T18:00:00.000Z",
      });
      expect(entered.state.memory.ct).toEqual({ entered: true });
      const won = send(
        g,
        entered.state,
        ev(CONTEST_RESULT_EVENT, { nodeId: "ct", port: "place1" }),
      );
      expect(portTaken(won, "ct")).toBe("place1");
      const out = send(
        g,
        entered.state,
        ev(CONTEST_RESULT_EVENT, { nodeId: "ct", port: "not_placed" }),
      );
      expect(portTaken(out, "ct")).toBe("not_placed");
      const forged = send(
        g,
        entered.state,
        ev(CONTEST_RESULT_EVENT, { nodeId: "ct", port: "no_entry" }),
      );
      expect(forged.state.status).toBe("waiting");
    });

    it("takes 'No entry' when closed and 'Not placed' without results", () => {
      const g = graph(contest());
      const late = start(g, new Date("2026-12-21T00:00:00Z"));
      expect(portTaken(late, "ct")).toBe("no_entry");
      const r = start(g);
      const missed = advanceRun(g, r.state, { kind: "timer" }, facts, new Date(CLOSES));
      expect(portTaken(missed, "ct")).toBe("no_entry");
      const entered = send(g, r.state, ev(CONTEST_ENTERED_EVENT, { nodeId: "ct" }));
      const none = advanceRun(
        g,
        entered.state,
        { kind: "timer" },
        facts,
        new Date("2027-01-04T00:00:00Z"),
      );
      expect(portTaken(none, "ct")).toBe("not_placed");
    });

    it("shows the participant the prompt, then that their entry is in", () => {
      const g = graph(contest());
      const r = start(g);
      const before = journeyView({ graph: g, state: r.state, steps: [], grants: [] }).next;
      expect(before?.contest).toMatchObject({ entered: false, closesAt: CLOSES, maxLength: 500 });
      expect(before?.deadline).toBe(CLOSES);
      const entered = send(g, r.state, ev(CONTEST_ENTERED_EVENT, { nodeId: "ct" }));
      const after = journeyView({ graph: g, state: entered.state, steps: [], grants: [] }).next;
      expect(after?.contest?.entered).toBe(true);
      expect(after?.deadline).toBeUndefined();
      expect(publicContest(contest(), false)).not.toHaveProperty("placings");
      const done = journeyView({
        graph: g,
        state: { ...entered.state, status: "completed", nodeId: "done" },
        steps: [{ nodeId: "ct", outcome: "passed", port: "place2" }],
        grants: [],
      });
      expect(done.milestones).toEqual([
        { nodeId: "ct", kind: "placed", title: "Best fest memory: Runner-up" },
      ]);
    });
  });

  describe("referral", () => {
    it("counts friends the database credited to this step and completes at the target", () => {
      const g = graph(node("ref", "engagement.referral", { target: 2, timeoutHours: 48 }));
      const r = start(g);
      expect(r.state.wait).toMatchObject({ kind: "event", eventTypes: [REFERRAL_JOINED_EVENT] });
      const one = send(g, r.state, ev(REFERRAL_JOINED_EVENT, { nodeId: "ref", count: 1 }));
      expect(one.state.memory.ref).toEqual({ joined: 1 });
      // Other steps' links and repeated counts are ignored.
      expect(
        send(g, one.state, ev(REFERRAL_JOINED_EVENT, { nodeId: "x", count: 5 })).state.status,
      ).toBe("waiting");
      expect(
        send(g, one.state, ev(REFERRAL_JOINED_EVENT, { nodeId: "ref", count: 1 })).state.memory.ref,
      ).toEqual({ joined: 1 });
      const view = journeyView({ graph: g, state: one.state, steps: [], grants: [] }).next;
      expect(view?.progress).toEqual({ done: 1, needed: 2 });
      expect(view?.referral).toMatchObject({ target: 2, joined: 1 });
      const two = send(g, one.state, ev(REFERRAL_JOINED_EVENT, { nodeId: "ref", count: 2 }));
      expect(portTaken(two, "ref")).toBe("reached");
      const late = advanceRun(
        g,
        one.state,
        { kind: "timer" },
        facts,
        new Date("2026-12-20T00:00Z"),
      );
      expect(portTaken(late, "ref")).toBe("timeout");
    });

    it("has a 'Timed out' path only with a time limit", () => {
      const def = defaultRegistry.live("engagement.referral")!;
      const ports = (timeoutHours: number) =>
        def
          .ports(
            def.schema.parse({
              ...(def.defaults as Record<string, unknown>),
              timeoutHours,
            }) as never,
          )
          .map((p) => p.id);
      expect(ports(0)).toEqual(["reached"]);
      expect(ports(24)).toEqual(["reached", "timeout"]);
      expect(publicReferral(node("ref", "engagement.referral"), 9)).toMatchObject({
        target: 3,
        joined: 3,
      });
    });
  });
});
