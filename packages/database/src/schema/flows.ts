// Drizzle definitions for campaign flows (insforge/migrations/20261207120000_campaign-flows.sql).
// The SQL is the source of truth; the schema-drift test compares both.
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** One editable flow per campaign. `graph` is a FlowGraph from @engage/flows. */
export const campaignFlows = pgTable("campaign_flows", {
  organizationId: uuid("organization_id").notNull(),
  campaignId: uuid("campaign_id").primaryKey(),
  graph: jsonb("graph").notNull(),
  revision: integer("revision").notNull().default(1),
  publishedVersion: integer("published_version"),
  updatedBy: uuid("updated_by"),
  createdAt,
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** Phase 8: the published version whose scheduled start has fired. */
  scheduleFiredVersion: integer("schedule_fired_version"),
  /** Phase 8: SHA-256 of the journey webhook key (the key is shown once, never stored). */
  webhookKeyHash: text("webhook_key_hash"),
  webhookKeyHint: text("webhook_key_hint"),
  webhookKeyCreatedAt: timestamp("webhook_key_created_at", { withTimezone: true }),
});

/** Immutable published snapshots. */
export const campaignFlowVersions = pgTable(
  "campaign_flow_versions",
  {
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    version: integer("version").notNull(),
    graph: jsonb("graph").notNull(),
    draftRevision: integer("draft_revision").notNull(),
    publishedBy: uuid("published_by"),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.version] })],
);

export const flowRunStatuses = ["active", "waiting", "completed", "failed", "cancelled"] as const;
export type FlowRunStatus = (typeof flowRunStatuses)[number];

/** One participant's journey, pinned to a flow version. Written only by worker functions. */
export const flowRuns = pgTable(
  "flow_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    flowVersion: integer("flow_version").notNull(),
    participationId: uuid("participation_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    status: text("status", { enum: flowRunStatuses }).notNull().default("active"),
    state: jsonb("state").notNull(),
    revision: integer("revision").notNull().default(1),
    waitingFor: text("waiting_for").array().notNull().default([]),
    waitUntil: timestamp("wait_until", { withTimezone: true }),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastError: text("last_error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    unique("flow_runs_participation_key").on(t.participationId),
    unique("flow_runs_org_id_key").on(t.organizationId, t.id),
    index("flow_runs_campaign_idx").on(t.organizationId, t.campaignId, t.status),
  ],
);

export const flowRunSteps = pgTable(
  "flow_run_steps",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    organizationId: uuid("organization_id").notNull(),
    runId: uuid("run_id").notNull(),
    seq: integer("seq").notNull(),
    nodeId: text("node_id").notNull(),
    nodeType: text("node_type").notNull(),
    outcome: text("outcome").notNull(),
    port: text("port"),
    detail: jsonb("detail"),
    eventId: uuid("event_id"),
    createdAt,
  },
  (t) => [unique("flow_run_steps_seq_key").on(t.runId, t.seq)],
);

export const flowRunEvents = pgTable(
  "flow_run_events",
  {
    runId: uuid("run_id").notNull(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.eventId] })],
);

export const customerTags = pgTable(
  "customer_tags",
  {
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    tag: text("tag").notNull(),
    source: text("source").notNull(),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.customerId, t.tag] })],
);

// Phase 3 (20261208090000_flows-phase3.sql): rewards issued by reward-unlock steps.
export const flowRewardGrants = pgTable(
  "flow_reward_grants",
  {
    runId: uuid("run_id").notNull(),
    nodeId: text("node_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    rewardId: uuid("reward_id").notNull(),
    claimId: uuid("claim_id"),
    status: text("status").notNull(),
    reason: text("reason"),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.runId, t.nodeId] })],
);

// Phase 9 (20261213090000_flows-phase9.sql): codes created by "Generate code" steps.
export const flowCodes = pgTable(
  "flow_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    runId: uuid("run_id").notNull(),
    nodeId: text("node_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    code: text("code").notNull(),
    createdAt,
  },
  (t) => [
    unique("flow_codes_run_node_key").on(t.runId, t.nodeId),
    unique("flow_codes_org_code_key").on(t.organizationId, t.code),
    index("flow_codes_campaign_idx").on(t.organizationId, t.campaignId, t.nodeId),
  ],
);

// Phase 4 (20261208120000_flows-phase4.sql): messages queued by message steps. No addresses.
export const flowMessages = pgTable("flow_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  campaignId: uuid("campaign_id").notNull(),
  runId: uuid("run_id").notNull(),
  nodeId: text("node_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  channel: text("channel").notNull(),
  status: text("status").notNull(),
  skipReason: text("skip_reason"),
  content: jsonb("content").notNull(),
  provider: text("provider"),
  providerMessageId: text("provider_message_id"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  lastError: text("last_error"),
  unsubscribeTokenHash: text("unsubscribe_token_hash"),
  createdAt,
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});

// Phase 5 (20261209090000_flows-phase5.sql): saved customer segments (a SegmentDefinition from
// @engage/flows) and stored AI recommendations with the aggregate metrics they were based on.
export const customerSegments = pgTable("customer_segments", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  definition: jsonb("definition").notNull(),
  status: text("status").notNull().default("active"),
  /** Phase 6: "rules" (matched by `definition`) or "managed" (members added by journeys). */
  kind: text("kind").notNull().default("rules"),
  createdBy: uuid("created_by"),
  createdAt,
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const flowRecommendations = pgTable(
  "flow_recommendations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    flowVersion: integer("flow_version"),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    evidence: jsonb("evidence").notNull(),
    action: text("action").notNull(),
    expectedBenefit: text("expected_benefit").notNull(),
    confidence: text("confidence").notNull(),
    changeInstruction: text("change_instruction"),
    status: text("status").notNull().default("open"),
    model: text("model"),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    metrics: jsonb("metrics").notNull(),
    createdBy: uuid("created_by"),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt,
  },
  (t) => [index("flow_recommendations_campaign_idx").on(t.organizationId, t.campaignId)],
);

// Phase 6 (20261210090000_flows-phase6.sql): members of managed segments, browser push
// subscriptions, and the choices AI steps made.
export const customerSegmentMembers = pgTable(
  "customer_segment_members",
  {
    organizationId: uuid("organization_id").notNull(),
    segmentId: uuid("segment_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    runId: uuid("run_id"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.segmentId, t.customerId] }),
    index("customer_segment_members_customer_idx").on(t.organizationId, t.customerId),
  ],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt,
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokeReason: text("revoke_reason"),
  },
  (t) => [unique("push_subscriptions_endpoint_key").on(t.organizationId, t.endpoint)],
);

export const flowAiDecisions = pgTable(
  "flow_ai_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    runId: uuid("run_id").notNull(),
    nodeId: text("node_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    step: text("step").notNull(),
    options: text("options").array().notNull(),
    status: text("status").notNull().default("queued"),
    choice: text("choice"),
    reason: text("reason"),
    fallbackReason: text("fallback_reason"),
    model: text("model"),
    /** What the AI was shown: counts, tags, segment names and reachable channels only. */
    facts: jsonb("facts"),
    attempts: integer("attempts").notNull().default(0),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    createdAt,
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [unique("flow_ai_decisions_run_node_key").on(t.runId, t.nodeId)],
);

// Phase 10 (20261214090000_flows-phase10.sql): profile fields set by journeys or the team,
// each campaign's webhook signing secret, and outgoing webhook requests.
export const customerAttributes = pgTable(
  "customer_attributes",
  {
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    source: text("source").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "customer_attributes_pkey", columns: [t.customerId, t.key] }),
    index("customer_attributes_org_key_idx").on(t.organizationId, t.key),
  ],
);

/** No table access for the app: only definer functions read or write the secret. */
export const flowSigningSecrets = pgTable("flow_signing_secrets", {
  campaignId: uuid("campaign_id").primaryKey(),
  organizationId: uuid("organization_id").notNull(),
  secret: text("secret").notNull(),
  hint: text("hint").notNull(),
  createdBy: uuid("created_by"),
  createdAt,
});

export const flowWebhookRequests = pgTable(
  "flow_webhook_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    runId: uuid("run_id").notNull(),
    nodeId: text("node_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    url: text("url").notNull(),
    event: text("event").notNull(),
    includeContact: boolean("include_contact").notNull().default(false),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    responseStatus: integer("response_status"),
    lastError: text("last_error"),
    createdAt,
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    unique("flow_webhook_requests_run_node_key").on(t.runId, t.nodeId),
    index("flow_webhook_requests_campaign_idx").on(t.organizationId, t.campaignId, t.nodeId),
  ],
);

/**
 * A participant's answer to a form step (phase 11): one per participation and step.
 * `tally` holds closed answers (`question=value`) for counting; free text stays in `answers`.
 */
export const flowFormResponses = pgTable(
  "flow_form_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    runId: uuid("run_id"),
    nodeId: text("node_id").notNull(),
    nodeType: text("node_type").notNull(),
    flowVersion: integer("flow_version").notNull(),
    answers: jsonb("answers").$type<Record<string, unknown>>().notNull(),
    tally: text("tally").array().notNull().default([]),
    port: text("port").notNull(),
    score: integer("score"),
    total: integer("total"),
    createdAt,
  },
  (t) => [
    unique("flow_form_responses_participation_node_key").on(t.participationId, t.nodeId),
    index("flow_form_responses_campaign_idx").on(t.organizationId, t.campaignId, t.nodeId),
    index("flow_form_responses_run_idx").on(t.runId),
  ],
);

/** Phase 12: one play per participation and game step. `prizeId` null: no prize. */
export const flowGamePlays = pgTable(
  "flow_game_plays",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    runId: uuid("run_id"),
    nodeId: text("node_id").notNull(),
    nodeType: text("node_type").notNull(),
    flowVersion: integer("flow_version").notNull(),
    prizeId: text("prize_id"),
    prizeLabel: text("prize_label"),
    port: text("port").notNull(),
    createdAt,
  },
  (t) => [
    unique("flow_game_plays_participation_node_key").on(t.participationId, t.nodeId),
    index("flow_game_plays_prize_idx").on(t.organizationId, t.campaignId, t.nodeId, t.prizeId),
    index("flow_game_plays_run_idx").on(t.runId),
  ],
);

/** Phase 12: one location check per participation and step; never the position itself. */
export const flowLocationChecks = pgTable(
  "flow_location_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    runId: uuid("run_id"),
    nodeId: text("node_id").notNull(),
    flowVersion: integer("flow_version").notNull(),
    port: text("port").notNull(),
    distanceM: integer("distance_m").notNull(),
    createdAt,
  },
  (t) => [
    unique("flow_location_checks_participation_node_key").on(t.participationId, t.nodeId),
    index("flow_location_checks_campaign_idx").on(t.organizationId, t.campaignId, t.nodeId),
    index("flow_location_checks_run_idx").on(t.runId),
  ],
);

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Phase 13 (20261217090000_flows-phase13.sql): WhatsApp codes for OTP steps. Only a salted hash
 * is kept for checking; `pendingCode` holds the code until the worker claims it for delivery.
 * Not readable by the app role.
 */
export const flowOtpCodes = pgTable(
  "flow_otp_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    runId: uuid("run_id"),
    nodeId: text("node_id").notNull(),
    flowVersion: integer("flow_version").notNull(),
    phone: text("phone").notNull(),
    template: text("template").notNull(),
    language: text("language").notNull(),
    salt: text("salt").notNull(),
    codeHash: text("code_hash").notNull(),
    pendingCode: text("pending_code"),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull(),
    expiresAt: ts("expires_at").notNull(),
    deliveryStatus: text("delivery_status").notNull().default("queued"),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    lastError: text("last_error"),
    createdAt,
    sentAt: ts("sent_at"),
    verifiedAt: ts("verified_at"),
  },
  (t) => [index("flow_otp_codes_campaign_idx").on(t.organizationId, t.campaignId, t.nodeId)],
);

/** Phase 13: one written contest entry per participation and step, with the organiser's call. */
export const flowContestEntries = pgTable(
  "flow_contest_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    runId: uuid("run_id"),
    nodeId: text("node_id").notNull(),
    flowVersion: integer("flow_version").notNull(),
    body: text("body").notNull(),
    shortlisted: boolean("shortlisted").notNull().default(false),
    place: text("place"),
    judgedBy: uuid("judged_by"),
    judgedAt: ts("judged_at"),
    createdAt,
  },
  (t) => [
    unique("flow_contest_entries_participation_node_key").on(t.participationId, t.nodeId),
    index("flow_contest_entries_campaign_idx").on(
      t.organizationId,
      t.campaignId,
      t.nodeId,
      t.createdAt,
    ),
  ],
);

/** Phase 13: a contest step's announced results (once per campaign and step). */
export const flowContestResults = pgTable(
  "flow_contest_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    nodeId: text("node_id").notNull(),
    entries: integer("entries").notNull(),
    placed: integer("placed").notNull(),
    announcedBy: uuid("announced_by"),
    announcedAt: ts("announced_at").notNull().defaultNow(),
  },
  (t) => [unique("flow_contest_results_campaign_node_key").on(t.campaignId, t.nodeId)],
);

/** Phase 13: invite codes, one per participation and referral step. */
export const flowReferralCodes = pgTable(
  "flow_referral_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    nodeId: text("node_id").notNull(),
    code: text("code").notNull(),
    createdAt,
  },
  (t) => [
    unique("flow_referral_codes_participation_node_key").on(t.participationId, t.nodeId),
    unique("flow_referral_codes_code_key").on(t.code),
  ],
);

/** Phase 13: friends who joined a campaign through an invite code (each friend once). */
export const flowReferrals = pgTable(
  "flow_referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    codeId: uuid("code_id").notNull(),
    nodeId: text("node_id").notNull(),
    referrerCustomerId: uuid("referrer_customer_id").notNull(),
    friendParticipationId: uuid("friend_participation_id").notNull(),
    friendCustomerId: uuid("friend_customer_id").notNull(),
    createdAt,
  },
  (t) => [
    unique("flow_referrals_friend_key").on(t.friendParticipationId),
    index("flow_referrals_code_idx").on(t.codeId),
  ],
);
