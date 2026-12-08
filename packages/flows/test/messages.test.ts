import { describe, expect, it } from "vitest";
import {
  advanceRun,
  aiCatalogue,
  type FlowEvent,
  type FlowGraph,
  initialRunState,
  type ParticipantFacts,
  renderMessage,
  unknownPlaceholders,
  validateFlow,
} from "../src/index.js";

const NOW = new Date("2026-12-08T10:00:00Z");
const facts: ParticipantFacts = {
  pointsBalance: 0,
  verifiedVisits: 0,
  uniqueCheckpoints: 0,
  uniqueBusinesses: 0,
  tags: [],
  consents: [],
};
const joined: FlowEvent = {
  id: "e0",
  type: "participation.created",
  occurredAt: NOW.toISOString(),
  campaignId: null,
  customerId: null,
  locationId: null,
  metadata: {},
};
const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({
  id,
  type,
  typeVersion: 1,
  position: { x: 0, y: 0 },
  config,
});
const edge = (source: string, target: string) => ({
  id: `${source}-${target}`,
  source,
  sourcePort: "out",
  target,
});

const graph: FlowGraph = {
  schemaVersion: 1,
  nodes: [
    node("join", "trigger.customer_registered"),
    node("mail", "communication.email", {
      subject: "Hi {{name}}",
      body: "Welcome to {{campaign}}.",
    }),
    node("text", "communication.sms", { body: "See you at {{campaign}}!" }),
    node("wa", "communication.whatsapp", {
      template: "fest_welcome",
      language: "ml",
      variables: ["{{name}}", "Bathery Fest"],
    }),
    node("done", "end.completed"),
  ],
  edges: [edge("join", "mail"), edge("mail", "text"), edge("text", "wa"), edge("wa", "done")],
};

describe("message steps", () => {
  it("validate, and reject unknown placeholders and bad template names", () => {
    expect(validateFlow(graph, { forPublish: true }).ok).toBe(true);
    const bad = structuredClone(graph);
    bad.nodes[1]!.config = { subject: "Hi {{phone}}", body: "x" };
    bad.nodes[3]!.config = { template: "Fest Welcome", language: "ml", variables: [] };
    const issues = validateFlow(bad, { forPublish: true }).issues.filter(
      (i) => i.level === "error",
    );
    expect(issues.map((i) => i.nodeId).sort()).toEqual(["mail", "wa"]);
    expect(unknownPlaceholders("{{name}} {{ phone }} {{campaign}}")).toEqual(["phone"]);
  });

  it("emit one send_message effect each and carry on, whatever the consent", () => {
    const result = advanceRun(
      graph,
      initialRunState(),
      { kind: "start", event: joined },
      facts,
      NOW,
    );
    expect(result.state).toMatchObject({ status: "completed", nodeId: "done" });
    expect(result.effects).toEqual([
      {
        kind: "send_message",
        nodeId: "mail",
        message: { channel: "email", subject: "Hi {{name}}", body: "Welcome to {{campaign}}." },
      },
      {
        kind: "send_message",
        nodeId: "text",
        message: { channel: "sms", body: "See you at {{campaign}}!" },
      },
      {
        kind: "send_message",
        nodeId: "wa",
        message: {
          channel: "whatsapp",
          template: "fest_welcome",
          language: "ml",
          variables: ["{{name}}", "Bathery Fest"],
        },
      },
    ]);
  });

  it("are offered to the AI as live steps", () => {
    const types = aiCatalogue().map((c) => c.type);
    expect(types).toEqual(
      expect.arrayContaining([
        "communication.email",
        "communication.sms",
        "communication.whatsapp",
      ]),
    );
    expect(types).not.toContain("engagement.spin_win");
    // Needs a person's approval in the editor, so the flow builder doesn't use it.
    expect(types).not.toContain("ai.content");
  });
});

describe("renderMessage", () => {
  const vars = { name: "Asha", campaign: "Bathery Fest" };
  const link = "https://app.engage.test/u/tok";

  it("fills placeholders and always adds the opt-out link to email and SMS", () => {
    expect(
      renderMessage(
        { channel: "email", subject: "Hi {{name}}", body: "Welcome to {{campaign}}." },
        vars,
        link,
      ),
    ).toEqual({
      channel: "email",
      subject: "Hi Asha",
      text: expect.stringMatching(
        /^Welcome to Bathery Fest\.\n[\s\S]*Unsubscribe: https:\/\/app\.engage\.test\/u\/tok$/,
      ),
      unsubscribeUrl: link,
    });
    expect(renderMessage({ channel: "sms", body: "Hi {{name}}" }, vars, link)).toEqual({
      channel: "sms",
      text: `Hi Asha Opt out: ${link}`,
    });
    expect(
      renderMessage(
        {
          channel: "whatsapp",
          template: "t",
          language: "en",
          variables: ["{{name}}", "{{unknown}}"],
        },
        vars,
        link,
      ),
    ).toEqual({ channel: "whatsapp", template: "t", language: "en", variables: ["Asha", ""] });
  });
});
