import { describe, expect, it } from "vitest";
import {
  advanceRun,
  checkResponse,
  defaultRegistry,
  type FlowEvent,
  type FlowGraph,
  type FlowNode,
  FORM_ANSWERED_EVENT,
  FORM_SUBMITTED_EVENT,
  initialRunState,
  journeyView,
  LINK_CLICKED_EVENT,
  normalizePhone,
  notStartedView,
  type ParticipantFacts,
  publicForm,
  type RunState,
  triggerAccepts,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-15T10:00:00Z");
const LATER = new Date("2027-01-30T10:00:00Z");
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const CUSTOMER = "00000000-0000-4000-8000-000000000001";

const baseFacts: ParticipantFacts = {
  customerId: CUSTOMER,
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
  segments: [],
  attributes: {},
  contact: { name: false, phone: false },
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

const defaults = (type: string) => {
  const def = defaultRegistry.live(type)!;
  return structuredClone(def.defaults) as Record<string, unknown>;
};
const node = (id: string, type: string, config: Record<string, unknown> = {}): FlowNode => ({
  id,
  type,
  typeVersion: 1,
  position: { x: 0, y: 0 },
  config: { ...defaults(type), ...config },
});

/** trigger → step → done, with the step's other ports going to "other". */
function graph(step: FlowNode, trigger: FlowNode = node("start", "trigger.customer_registered")) {
  const def = defaultRegistry.live(step.type)!;
  const parsed = def.schema.safeParse(step.config);
  const ports = parsed.success ? def.ports(parsed.data as never) : [{ id: "answered" }];
  const g: FlowGraph = {
    schemaVersion: 1,
    nodes: [
      trigger,
      step,
      { ...node("done", "end.completed"), position: { x: 0, y: 2 } },
      { ...node("other", "end.failed", { reason: "" }), position: { x: 0, y: 3 } },
    ],
    edges: [
      { id: "e0", source: trigger.id, sourcePort: "out", target: step.id },
      ...ports.map((p, i) => ({
        id: `e${i + 1}`,
        source: step.id,
        sourcePort: p.id,
        target: i === 0 ? "done" : "other",
      })),
    ],
  };
  return g;
}

const start = (g: FlowGraph, facts = baseFacts) =>
  advanceRun(
    g,
    initialRunState(),
    { kind: "start", event: ev("participation.created") },
    facts,
    NOW,
  );
const answered = (g: FlowGraph, state: RunState, metadata: Record<string, unknown>) =>
  advanceRun(g, state, { kind: "event", event: ev(FORM_ANSWERED_EVENT, metadata) }, baseFacts, NOW);

describe("phase 11: forms and questions", () => {
  it("makes the nine steps live and keeps the rest planned for phase 12", () => {
    for (const t of [
      "trigger.link_click",
      "trigger.form_submission",
      "customer.registration_form",
      "customer.phone",
      "customer.custom_form",
      "customer.profile",
      "engagement.quiz",
      "engagement.poll",
      "engagement.survey",
    ]) {
      expect(defaultRegistry.live(t), t).toBeTruthy();
    }
    const planned = defaultRegistry.all().filter((d) => d.availability === "planned");
    expect(planned.map((d) => d.type).sort()).toEqual([
      "condition.location",
      "customer.whatsapp_otp",
      "engagement.challenge",
      "engagement.contest",
      "engagement.referral",
      "engagement.scratch_card",
      "engagement.spin_win",
      "engagement.treasure_hunt",
    ]);
    expect(planned.every((d) => d.availability === "planned" && d.phase === 12)).toBe(true);
  });

  it("publishes each form step with its default settings", () => {
    for (const t of [
      "customer.registration_form",
      "customer.phone",
      "customer.custom_form",
      "customer.profile",
      "engagement.quiz",
      "engagement.poll",
      "engagement.survey",
    ]) {
      const r = validateFlow(graph(node("s", t)), { forPublish: true });
      expect(
        r.issues.filter((i) => i.level === "error"),
        t,
      ).toEqual([]);
    }
    for (const t of ["trigger.form_submission", "trigger.link_click"]) {
      const g = graph(node("s", "automation.add_tag", { tag: "x" }), node("start", t));
      expect(
        validateFlow(g, { forPublish: true }).issues.filter((i) => i.level === "error"),
        t,
      ).toEqual([]);
    }
  });

  it("checks question settings", () => {
    const bad = (config: Record<string, unknown>, type = "customer.custom_form") =>
      validateFlow(graph(node("s", type, config)), { forPublish: true })
        .issues.filter((i) => i.level === "error")
        .map((i) => i.message);
    const q = {
      id: "q1",
      label: "Pick",
      kind: "choice",
      options: ["A"],
      required: true,
      saveAs: "",
    };
    expect(bad({ questions: [q] })).toContain("Add at least two options.");
    expect(bad({ questions: [{ ...q, kind: "text", options: ["A", "B"] }] })).toContain(
      "Only choice questions have options.",
    );
    expect(bad({ questions: [{ ...q, options: ["A", "a"] }] })).toContain(
      "Options must be different.",
    );
    expect(bad({ questions: [] })).toContain("Add at least one question.");
    // Profile questions must save to a field and hold a single value.
    expect(
      bad({ questions: [{ ...q, options: ["A", "B"], saveAs: "" }] }, "customer.profile"),
    ).toContain("Name the profile field each answer goes to.");
    expect(
      bad(
        { questions: [{ ...q, kind: "multi", options: ["A", "B"], saveAs: "x" }] },
        "customer.profile",
      ),
    ).toEqual([expect.stringContaining("Profile fields hold one value")]);
    // Quiz: the pass mark can't exceed the questions, the right answer must exist.
    expect(bad({ passCount: 2 }, "engagement.quiz")).toContain(
      "The pass mark can't be more than the number of questions.",
    );
    expect(
      bad(
        { questions: [{ id: "q1", label: "?", options: ["a", "b"], correct: 3 }] },
        "engagement.quiz",
      ),
    ).toContain("Choose the right answer.");
  });

  it("waits for the answer, then takes the port the server chose", () => {
    const g = graph(node("form", "customer.custom_form"));
    const r = start(g);
    expect(r.state.status).toBe("waiting");
    expect(r.state.wait).toEqual({
      kind: "event",
      eventTypes: [FORM_ANSWERED_EVENT],
      timeoutAt: "2026-12-22T10:00:00.000Z",
    });
    // Another step's answer, or a port the step doesn't have, is ignored.
    expect(answered(g, r.state, { nodeId: "other", port: "answered" }).state.nodeId).toBe("form");
    expect(answered(g, r.state, { nodeId: "form", port: "no_answer" }).state.status).toBe(
      "waiting",
    );
    const done = answered(g, r.state, { nodeId: "form", port: "answered" });
    expect([done.state.status, done.state.nodeId]).toEqual(["completed", "done"]);
    // No answer in time.
    const late = advanceRun(g, r.state, { kind: "timer" }, baseFacts, LATER);
    expect([late.state.status, late.state.nodeId]).toEqual(["failed", "other"]);
  });

  it("skips registration, phone and profile steps when the details are known", () => {
    const facts: ParticipantFacts = {
      ...baseFacts,
      contact: { name: true, phone: true },
      attributes: { favourite_category: "Food" },
    };
    for (const t of ["customer.registration_form", "customer.phone", "customer.profile"]) {
      const r = start(graph(node("s", t)), facts);
      expect(r.state.status, t).toBe("completed");
      expect(r.steps.find((x) => x.nodeId === "s")?.detail).toEqual({ skipped: "known" });
      // Asked when unknown or when skipping is off.
      expect(start(graph(node("s", t))).state.status, t).toBe("waiting");
      expect(start(graph(node("s", t, { skipIfKnown: false })), facts).state.status, t).toBe(
        "waiting",
      );
    }
    // A required phone isn't known from a name alone.
    const nameOnly = { ...baseFacts, contact: { name: true, phone: false } };
    expect(
      start(graph(node("s", "customer.registration_form", { phone: "required" })), nameOnly).state
        .status,
    ).toBe("waiting");
    expect(
      start(graph(node("s", "customer.registration_form", { phone: "optional" })), nameOnly).state
        .status,
    ).toBe("completed");
  });

  it("scores quizzes on the server and keeps the answers out of the participant's form", () => {
    const quiz = node("quiz", "engagement.quiz", {
      questions: [
        { id: "q1", label: "Capital of France?", options: ["Paris", "Lyon"], correct: 0 },
        { id: "q2", label: "2 + 2?", options: ["3", "4", "5"], correct: 1 },
      ],
      passCount: 2,
    });
    const form = publicForm(quiz)!;
    expect(JSON.stringify(form)).not.toContain('"correct"');
    expect(form.questions.map((q) => q.kind)).toEqual(["choice", "choice"]);

    const pass = checkResponse(quiz, { q1: "Paris", q2: "4" });
    expect(pass).toMatchObject({
      ok: true,
      port: "passed",
      score: 2,
      total: 2,
      tally: ["q1=right", "q2=right"],
    });
    const fail = checkResponse(quiz, { q1: "Paris", q2: "3" });
    expect(fail).toMatchObject({ ok: true, port: "failed", score: 1, total: 2 });
    expect(checkResponse(quiz, { q1: "Paris" })).toEqual({
      ok: false,
      errors: { q2: "Please answer this." },
    });
    expect(checkResponse(quiz, { q1: "Rome", q2: "4" })).toMatchObject({
      ok: false,
      errors: { q1: "Choose one of the options." },
    });

    const g = graph(quiz);
    const r = answered(g, start(g).state, { nodeId: "quiz", port: "passed", score: 2, total: 2 });
    expect(r.steps.find((s) => s.nodeId === "quiz" && s.outcome === "passed")?.detail).toEqual({
      score: 2,
      total: 2,
    });
  });

  it("checks every question kind and never tallies free text", () => {
    const form = node("f", "customer.custom_form", {
      questions: [
        { id: "t", label: "Comment", kind: "text", options: [], required: false, saveAs: "" },
        { id: "n", label: "Age", kind: "number", options: [], required: false, saveAs: "age" },
        {
          id: "c",
          label: "Shop",
          kind: "choice",
          options: ["North", "South"],
          required: true,
          saveAs: "shop",
        },
        {
          id: "m",
          label: "Likes",
          kind: "multi",
          options: ["Food", "Music", "Art"],
          required: false,
          saveAs: "",
        },
        { id: "y", label: "Again?", kind: "yes_no", options: [], required: false, saveAs: "again" },
        { id: "r", label: "Rate", kind: "rating", options: [], required: false, saveAs: "" },
        { id: "d", label: "Birthday", kind: "date", options: [], required: false, saveAs: "" },
      ],
    });
    const ok = checkResponse(form, {
      t: "  Great fest!\nThanks  ",
      n: "34",
      c: "South",
      m: ["Music", "Food"],
      y: false,
      r: 5,
      d: "1990-02-28",
    });
    expect(ok).toEqual({
      ok: true,
      answers: {
        t: "Great fest!\nThanks",
        n: 34,
        c: "South",
        m: ["Food", "Music"],
        y: false,
        r: 5,
        d: "1990-02-28",
      },
      port: "answered",
      saves: [
        { key: "age", value: "34" },
        { key: "shop", value: "South" },
        { key: "again", value: "no" },
      ],
      contact: {},
      score: null,
      total: null,
      tally: ["c=South", "m=Food", "m=Music", "y=no", "r=5"],
    });
    const bad = checkResponse(form, {
      c: "East",
      n: "lots",
      r: 6,
      d: "2026-02-30",
      y: "yes",
      m: ["Dance"],
      extra: 1,
    });
    expect(bad).toEqual({
      ok: false,
      errors: {
        c: "Choose one of the options.",
        n: "Enter a number.",
        r: "Choose 1 to 5.",
        d: "Enter a date.",
        y: "Choose yes or no.",
        m: "Choose from the options.",
        _: "Unknown question.",
      },
    });
    // Saved answers keep to the 100-character field limit and one line.
    const long = node("f", "customer.custom_form", {
      questions: [
        { id: "t", label: "Bio", kind: "text", options: [], required: true, saveAs: "bio" },
      ],
    });
    expect(checkResponse(long, { t: "x".repeat(101) })).toMatchObject({ ok: false });
    expect(checkResponse(long, { t: "a\nb" })).toMatchObject({ ok: false });
  });

  it("collects contact details from registration and phone steps", () => {
    expect(normalizePhone("+44 7700 900-123")).toBe("+447700900123");
    expect(normalizePhone("0044 7700 900123")).toBe("+447700900123");
    expect(normalizePhone("07700 900123")).toBeNull();
    const reg = node("r", "customer.registration_form", { phone: "optional" });
    expect(publicForm(reg)!.questions.map((q) => [q.id, q.kind, q.required])).toEqual([
      ["name", "name", true],
      ["phone", "phone", false],
    ]);
    expect(checkResponse(reg, { name: " Asha ", phone: "" })).toMatchObject({
      ok: true,
      contact: { name: "Asha" },
    });
    expect(checkResponse(reg, { name: "Asha", phone: "12" })).toMatchObject({ ok: false });
    expect(checkResponse(node("p", "customer.phone"), { phone: "+91 98765 43210" })).toMatchObject({
      ok: true,
      contact: { phone: "+919876543210" },
      saves: [],
    });
  });

  it("splits polls by answer when asked", () => {
    const poll = node("poll", "engagement.poll", {
      options: ["Food walk", "Music night", "Art"],
      branchByAnswer: true,
      saveAs: "next_event",
    });
    const def = defaultRegistry.live("engagement.poll")!;
    expect(def.ports(def.schema.parse(poll.config) as never).map((p) => p.id)).toEqual([
      "o1",
      "o2",
      "o3",
      "no_answer",
    ]);
    expect(checkResponse(poll, { answer: "Art" })).toMatchObject({
      ok: true,
      port: "o3",
      saves: [{ key: "next_event", value: "Art" }],
      tally: ["answer=Art"],
    });
    expect(
      checkResponse(
        { ...poll, config: { ...poll.config, branchByAnswer: false } },
        { answer: "Art" },
      ),
    ).toMatchObject({ port: "answered" });
    const g = graph(poll);
    const r = answered(g, start(g).state, { nodeId: "poll", port: "o1" });
    expect(r.state.nodeId).toBe("done");
  });

  it("starts journeys from a submitted form or the tracked link", () => {
    const formTrigger = node("start", "trigger.form_submission");
    const g = graph(node("s", "automation.add_tag", { tag: "x" }), formTrigger);
    expect(triggerAccepts(g, ev(FORM_SUBMITTED_EVENT, { nodeId: "start" }))).toBe(true);
    expect(triggerAccepts(g, ev("participation.created"))).toBe(false);
    expect(checkResponse(formTrigger, { q1: "Friends told me" })).toMatchObject({
      ok: true,
      port: "out",
    });

    const view = notStartedView(g)!;
    expect(view.status).toBe("not_started");
    expect(view.next?.form?.nodeId).toBe("start");
    expect(notStartedView(graph(node("s", "automation.add_tag", { tag: "x" })))).toBeNull();

    const link = graph(
      node("s", "automation.add_tag", { tag: "x" }),
      node("start", "trigger.link_click"),
    );
    expect(triggerAccepts(link, ev(LINK_CLICKED_EVENT))).toBe(true);
    const bad = validateFlow(
      graph(
        node("s", "automation.add_tag", { tag: "x" }),
        node("start", "trigger.link_click", { url: "http://x.test" }),
      ),
      { forPublish: true },
    );
    expect(bad.issues.map((i) => i.message)).toContain("Use a full https:// address.");
  });

  it("shows the participant the open form and their quiz score", () => {
    const quiz = node("quiz", "engagement.quiz");
    const g = graph(quiz);
    const waiting = start(g).state;
    const view = journeyView({ graph: g, state: waiting, steps: [], grants: [] });
    expect(view.next).toMatchObject({
      title: "Fest quiz",
      deadline: waiting.wait?.kind === "event" ? waiting.wait.timeoutAt : "",
      form: { nodeId: "quiz", submitLabel: "Check my answers" },
    });
    const done = answered(g, waiting, { nodeId: "quiz", port: "passed", score: 1, total: 1 });
    const after = journeyView({
      graph: g,
      state: done.state,
      steps: [...done.steps],
      grants: [],
      responses: [{ nodeId: "quiz", score: 1, total: 1 }],
    });
    expect(after.milestones).toEqual([
      { nodeId: "quiz", kind: "quiz", title: "Fest quiz: 1 of 1 right" },
    ]);
    // No score shown when the organiser turned it off.
    const hidden = graph(node("quiz", "engagement.quiz", { showScore: false }));
    expect(
      journeyView({
        graph: hidden,
        state: done.state,
        steps: [...done.steps],
        grants: [],
        responses: [{ nodeId: "quiz", score: 1, total: 1 }],
      }).milestones,
    ).toEqual([]);
  });
});
