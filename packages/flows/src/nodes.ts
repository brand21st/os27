import { z } from "zod";
import {
  type LiveNodeDefinition,
  NodeRegistry,
  type PlannedNodeDefinition,
  type PortDefinition,
} from "./registry.js";
import { assignVariant, VARIANT_IDS } from "./experiments.js";
import { AI_DECIDED_EVENT, type AiStepKind } from "./ai-steps.js";
import { MESSAGE_PLACEHOLDERS, type OutgoingMessage, unknownPlaceholders } from "./messages.js";
import { webhookUrlProblem } from "./net.js";
import {
  answerWait,
  FORM_ANSWERED_EVENT,
  FORM_SUBMITTED_EVENT,
  formText,
  LINK_CLICKED_EVENT,
  MAX_QUESTIONS,
  PROFILE_KINDS,
  questionList,
  QuizQuestion,
} from "./forms.js";
import {
  CHALLENGE_MEASURES,
  CHALLENGE_UNITS,
  clueList,
  GAME_PLAYED_EVENT,
  type GameConfig,
  gameText,
  LOCATION_CHECKED_EVENT,
  prizeList,
} from "./games.js";
import {
  communityText,
  CONTEST_ENTERED_EVENT,
  CONTEST_RESULT_EVENT,
  contestPorts,
  MAX_REFERRAL_TARGET,
  OTP_CHECKED_EVENT,
  placingList,
  REFERRAL_JOINED_EVENT,
} from "./community.js";
import type { ExecContext, FlowEffect, NodeResult, ParticipantFacts } from "./runtime.js";

/* ------------------------------------------------------------------ helpers */

const OUT: PortDefinition[] = [{ id: "out", label: "Next" }];
const YES_NO: PortDefinition[] = [
  { id: "yes", label: "Yes" },
  { id: "no", label: "No" },
];

function live<S extends z.ZodType>(def: Omit<LiveNodeDefinition<S>, "availability">) {
  return { ...def, availability: "live" } as unknown as LiveNodeDefinition;
}

const branch = (ok: boolean, detail?: Record<string, unknown>): NodeResult => ({
  kind: "next",
  port: ok ? "yes" : "no",
  detail,
});

const hours = (n: number) => n * 3_600_000;
const uuid = z.uuid().toLowerCase();

/* ------------------------------------------------------------------ triggers */

const customerRegistered = live({
  type: "trigger.customer_registered",
  category: "trigger",
  title: "Customer joins",
  description: "Starts the journey when someone joins the campaign.",
  icon: "UserPlus",
  version: 1,
  trigger: { eventTypes: ["participation.created"] },
  schema: z.object({}).strict(),
  defaults: {},
  fields: [],
  ports: () => OUT,
  execute: () => ({ kind: "next", port: "out" }),
});

/* ------------------------------------------------------------------ engagement */

const ShopCheckinConfig = z.object({
  count: z.number().int().min(1).max(50),
  distinct: z.boolean(),
  checkpointIds: z.array(uuid).max(100),
  timeoutHours: z.number().int().min(0).max(2160),
});

const shopCheckin = live({
  type: "engagement.shop_checkin",
  category: "engagement",
  title: "Shop check-in",
  description:
    "Waits until the customer has verified visits at participating shops (staff-confirmed or rotating QR).",
  icon: "Store",
  version: 1,
  schema: ShopCheckinConfig,
  defaults: { count: 1, distinct: true, checkpointIds: [], timeoutHours: 0 },
  fields: [
    { key: "count", label: "Check-ins needed", kind: "number", min: 1, max: 50 },
    {
      key: "distinct",
      label: "Count each shop once",
      kind: "boolean",
      help: "Off: repeat visits to the same shop count too.",
    },
    {
      key: "checkpointIds",
      label: "Only these checkpoints",
      kind: "checkpoints",
      help: "Leave empty to accept any checkpoint in the campaign.",
    },
    {
      key: "timeoutHours",
      label: "Give up after (hours)",
      kind: "number",
      min: 0,
      max: 2160,
      help: "0 waits for as long as the campaign runs. Otherwise a 'Timed out' path appears.",
    },
  ],
  ports: (c) =>
    c.timeoutHours > 0
      ? [
          { id: "done", label: "Done" },
          { id: "timeout", label: "Timed out" },
        ]
      : [{ id: "done", label: "Done" }],
  listensTo: ["visit.verified"],
  execute: (ctx: ExecContext<z.infer<typeof ShopCheckinConfig>>): NodeResult => {
    const c = ctx.config;
    const seen = Array.isArray(ctx.memory.seen) ? (ctx.memory.seen as string[]) : [];
    if (ctx.input.kind === "enter") {
      return {
        kind: "wait",
        wait: {
          kind: "event",
          eventTypes: ["visit.verified"],
          ...(c.timeoutHours > 0
            ? { timeoutAt: new Date(ctx.now.getTime() + hours(c.timeoutHours)).toISOString() }
            : {}),
        },
        memory: { seen: [] },
        detail: { needed: c.count },
      };
    }
    if (ctx.input.kind === "timer") {
      return { kind: "next", port: "timeout", detail: { counted: seen.length, needed: c.count } };
    }
    const event = ctx.input.event;
    const checkpointId =
      typeof event.metadata.checkpointId === "string" ? event.metadata.checkpointId : null;
    if (!checkpointId || (c.checkpointIds.length > 0 && !c.checkpointIds.includes(checkpointId))) {
      return { kind: "wait", wait: ctx.wait!, memory: { seen }, detail: { ignored: event.id } };
    }
    const key = c.distinct ? checkpointId : event.id;
    const next = seen.includes(key) ? seen : [...seen, key];
    if (next.length >= c.count) {
      return { kind: "next", port: "done", detail: { counted: next.length, needed: c.count } };
    }
    return {
      kind: "wait",
      wait: ctx.wait!,
      memory: { seen: next },
      detail: { counted: next.length, needed: c.count },
    };
  },
});

/* ------------------------------------------------------------------ conditions */

export const factKeys = [
  "points_balance",
  "verified_visits",
  "unique_checkpoints",
  "unique_businesses",
  "has_tag",
  "attribute",
] as const;

/** Profile field names (phase 10): lower-case letters, digits and "_", starting with a letter. */
export const ATTRIBUTE_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const attributeKey = z
  .string()
  .trim()
  .regex(ATTRIBUTE_KEY, "Field names use a-z, 0-9 and '_', starting with a letter.");
/** Profile field values: one line of up to 100 characters. */
const attributeValue = z
  .string()
  .trim()
  .max(100)
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { message: "Use a single line of text." });

const Rule = z.discriminatedUnion("fact", [
  z.object({
    fact: z.enum(["points_balance", "verified_visits", "unique_checkpoints", "unique_businesses"]),
    op: z.enum(["gte", "lte", "eq"]),
    value: z.number().int().min(0).max(10_000_000),
  }),
  z.object({
    fact: z.literal("has_tag"),
    op: z.enum(["is", "is_not"]),
    value: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Tags use a-z, 0-9, '-' and '_'"),
  }),
  // Phase 10: a profile field an "Update customer" step (or your team) set.
  z
    .object({
      fact: z.literal("attribute"),
      key: attributeKey,
      op: z.enum(["is", "is_not", "set", "not_set"]),
      value: attributeValue,
    })
    .refine((r) => r.op === "set" || r.op === "not_set" || r.value !== "", {
      message: "Enter the value to compare with.",
      path: ["value"],
    }),
]);
export type Rule = z.infer<typeof Rule>;

function numericFact(facts: ParticipantFacts, fact: Rule["fact"]): number {
  switch (fact) {
    case "points_balance":
      return facts.pointsBalance;
    case "verified_visits":
      return facts.verifiedVisits;
    case "unique_checkpoints":
      return facts.uniqueCheckpoints;
    case "unique_businesses":
      return facts.uniqueBusinesses;
    default:
      return 0;
  }
}

export function evaluateRule(rule: Rule, facts: ParticipantFacts): boolean {
  if (rule.fact === "attribute") {
    const v = facts.attributes?.[rule.key] ?? "";
    if (rule.op === "set") return v !== "";
    if (rule.op === "not_set") return v === "";
    // Values compare without regard to case or surrounding spaces ("Gold" is "gold").
    const same = v.toLowerCase() === rule.value.trim().toLowerCase();
    return rule.op === "is" ? same : !same;
  }
  if (rule.fact === "has_tag") {
    const has = facts.tags.includes(rule.value);
    return rule.op === "is" ? has : !has;
  }
  const v = numericFact(facts, rule.fact);
  if (rule.op === "gte") return v >= rule.value;
  if (rule.op === "lte") return v <= rule.value;
  return v === rule.value;
}

const IfElseConfig = z.object({
  match: z.enum(["all", "any"]),
  rules: z.array(Rule).min(1, "Add at least one rule").max(10),
});

const ifElse = live({
  type: "condition.if_else",
  category: "condition",
  title: "If / Else",
  description:
    "Splits the journey on points, visits, shops visited, customer tags or profile fields.",
  icon: "GitBranch",
  version: 1,
  schema: IfElseConfig,
  defaults: { match: "all", rules: [{ fact: "verified_visits", op: "gte", value: 1 }] },
  fields: [
    {
      key: "match",
      label: "Pass when",
      kind: "select",
      options: [
        { value: "all", label: "All rules match" },
        { value: "any", label: "Any rule matches" },
      ],
    },
    { key: "rules", label: "Rules", kind: "rules" },
  ],
  ports: () => YES_NO,
  execute: (ctx: ExecContext<z.infer<typeof IfElseConfig>>) => {
    const results = ctx.config.rules.map((r) => evaluateRule(r, ctx.facts));
    const ok = ctx.config.match === "all" ? results.every(Boolean) : results.some(Boolean);
    return branch(ok, { results });
  },
});

const PointsThresholdConfig = z.object({ min: z.number().int().min(1).max(10_000_000) });

const pointsThreshold = live({
  type: "condition.points_threshold",
  category: "condition",
  title: "Points threshold",
  description: "Checks whether the customer's points balance has reached a number.",
  icon: "Gauge",
  version: 1,
  schema: PointsThresholdConfig,
  defaults: { min: 100 },
  fields: [{ key: "min", label: "At least (points)", kind: "number", min: 1 }],
  ports: () => YES_NO,
  execute: (ctx: ExecContext<z.infer<typeof PointsThresholdConfig>>) =>
    branch(ctx.facts.pointsBalance >= ctx.config.min, { balance: ctx.facts.pointsBalance }),
});

const VisitCountConfig = z.object({
  min: z.number().int().min(1).max(1000),
  measure: z.enum(["visits", "checkpoints", "businesses"]),
});

const visitCount = live({
  type: "condition.visit_count",
  category: "condition",
  title: "Number of visits",
  description:
    "Checks how many verified visits, checkpoints or shops the customer has in this campaign.",
  icon: "Footprints",
  version: 1,
  schema: VisitCountConfig,
  defaults: { min: 3, measure: "businesses" },
  fields: [
    { key: "min", label: "At least", kind: "number", min: 1, max: 1000 },
    {
      key: "measure",
      label: "Count",
      kind: "select",
      options: [
        { value: "visits", label: "Verified visits" },
        { value: "checkpoints", label: "Different checkpoints" },
        { value: "businesses", label: "Different shops" },
      ],
    },
  ],
  ports: () => YES_NO,
  execute: (ctx: ExecContext<z.infer<typeof VisitCountConfig>>) => {
    const f = ctx.facts;
    const n =
      ctx.config.measure === "visits"
        ? f.verifiedVisits
        : ctx.config.measure === "checkpoints"
          ? f.uniqueCheckpoints
          : f.uniqueBusinesses;
    return branch(n >= ctx.config.min, { count: n });
  },
});

function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const DateTimeConfig = z
  .object({
    timezone: z.string().min(1).max(64).refine(validTimezone, "Unknown time zone"),
    daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1, "Pick at least one day").max(7),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
  })
  .refine((c) => c.endHour > c.startHour, {
    message: "The end hour must be after the start hour",
    path: ["endHour"],
  });

/** Local weekday (0 = Sunday) and hour of `at` in `timezone`. */
export function localDayHour(at: Date, timezone: string): { day: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(at);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd), hour };
}

const dateTime = live({
  type: "condition.date_time",
  category: "condition",
  title: "Date and time",
  description: "Checks the day of the week and time of day, in the campaign's time zone.",
  icon: "CalendarClock",
  version: 1,
  schema: DateTimeConfig,
  defaults: {
    timezone: "Asia/Kolkata",
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startHour: 9,
    endHour: 21,
  },
  fields: [
    { key: "timezone", label: "Time zone", kind: "text", placeholder: "Asia/Kolkata" },
    { key: "daysOfWeek", label: "Days (0 = Sunday)", kind: "list", placeholder: "0-6" },
    { key: "startHour", label: "From hour", kind: "number", min: 0, max: 23 },
    { key: "endHour", label: "Until hour", kind: "number", min: 1, max: 24 },
  ],
  ports: () => YES_NO,
  execute: (ctx: ExecContext<z.infer<typeof DateTimeConfig>>) => {
    const { day, hour } = localDayHour(ctx.now, ctx.config.timezone);
    const ok =
      ctx.config.daysOfWeek.includes(day) &&
      hour >= ctx.config.startHour &&
      hour < ctx.config.endHour;
    return branch(ok, { day, hour });
  },
});

/* ------------------------------------------------------------------ rewards */

const LoyaltyPointsConfig = z.object({ points: z.number().int().min(1).max(10_000) });

const loyaltyPoints = live({
  type: "reward.loyalty_points",
  category: "reward",
  title: "Give points",
  description:
    "Adds loyalty points to the customer's wallet. Paid once per journey, even on retries.",
  icon: "Coins",
  version: 1,
  schema: LoyaltyPointsConfig,
  defaults: { points: 50 },
  fields: [{ key: "points", label: "Points", kind: "number", min: 1, max: 10_000 }],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof LoyaltyPointsConfig>>) => ({
    kind: "next",
    port: "out",
    effects: [
      {
        kind: "award_points",
        nodeId: ctx.nodeId,
        points: ctx.config.points,
        label: "Campaign reward",
      },
    ],
  }),
});

/* ------------------------------------------------------------------ automation */

const DelayConfig = z
  .object({
    amount: z.number().int().min(1).max(10_000),
    unit: z.enum(["minutes", "hours", "days"]),
  })
  .refine((c) => delayMs(c) <= 90 * 86_400_000, {
    message: "Delays can be at most 90 days",
    path: ["amount"],
  });

function delayMs(c: { amount: number; unit: "minutes" | "hours" | "days" }): number {
  const unit = c.unit === "minutes" ? 60_000 : c.unit === "hours" ? 3_600_000 : 86_400_000;
  return c.amount * unit;
}

const delay = live({
  type: "automation.delay",
  category: "automation",
  title: "Wait",
  description: "Pauses the journey for a while before the next step.",
  icon: "Hourglass",
  version: 1,
  schema: DelayConfig,
  defaults: { amount: 1, unit: "days" },
  fields: [
    { key: "amount", label: "Wait for", kind: "number", min: 1 },
    {
      key: "unit",
      label: "Unit",
      kind: "select",
      options: [
        { value: "minutes", label: "Minutes" },
        { value: "hours", label: "Hours" },
        { value: "days", label: "Days" },
      ],
    },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof DelayConfig>>) => {
    if (ctx.input.kind === "timer") return { kind: "next", port: "out" };
    const until = new Date(ctx.now.getTime() + delayMs(ctx.config)).toISOString();
    return { kind: "wait", wait: { kind: "time", until }, detail: { until } };
  },
});

const AddTagConfig = z.object({
  tag: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Tags use a-z, 0-9, '-' and '_' (max 40)"),
});

const addTag = live({
  type: "automation.add_tag",
  category: "automation",
  title: "Add customer tag",
  description: "Tags the customer, e.g. 'festival-finisher', for later segments and conditions.",
  icon: "Tag",
  version: 1,
  schema: AddTagConfig,
  defaults: { tag: "engaged" },
  fields: [{ key: "tag", label: "Tag", kind: "text", placeholder: "festival-finisher" }],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof AddTagConfig>>) => ({
    kind: "next",
    port: "out",
    effects: [{ kind: "add_tag", nodeId: ctx.nodeId, tag: ctx.config.tag }],
  }),
});

/* ------------------------------------------------------------------ analytics */

const ConversionConfig = z.object({
  name: z.string().trim().min(2).max(60),
  value: z.number().min(0).max(100_000_000).nullable(),
});

const conversion = live({
  type: "analytics.conversion",
  category: "analytics",
  title: "Conversion event",
  description: "Records a conversion (with an optional value) for campaign analytics.",
  icon: "Target",
  version: 1,
  schema: ConversionConfig,
  defaults: { name: "Completed hunt", value: null },
  fields: [
    { key: "name", label: "Conversion name", kind: "text" },
    { key: "value", label: "Value (optional)", kind: "number", min: 0 },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof ConversionConfig>>) => ({
    kind: "next",
    port: "out",
    effects: [
      {
        kind: "track_conversion",
        nodeId: ctx.nodeId,
        name: ctx.config.name,
        value: ctx.config.value,
      },
    ],
  }),
});

const GoalConfig = z.object({ name: z.string().trim().min(2).max(60) });

const goal = live({
  type: "analytics.goal",
  category: "analytics",
  title: "Campaign goal",
  description: "Marks that the customer reached one of the campaign's goals.",
  icon: "Flag",
  version: 1,
  schema: GoalConfig,
  defaults: { name: "Goal reached" },
  fields: [{ key: "name", label: "Goal name", kind: "text" }],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof GoalConfig>>) => ({
    kind: "next",
    port: "out",
    effects: [{ kind: "goal_reached", nodeId: ctx.nodeId, name: ctx.config.name }],
  }),
});

/* ------------------------------------------------------------------ endings */

const completed = live({
  type: "end.completed",
  category: "end",
  title: "Journey complete",
  description: "Ends the journey as completed.",
  icon: "CircleCheck",
  version: 1,
  terminal: true,
  schema: z.object({}).strict(),
  defaults: {},
  fields: [],
  ports: () => [],
  execute: () => ({ kind: "end", status: "completed" }),
});

const FailedConfig = z.object({ reason: z.string().trim().max(120) });

const failed = live({
  type: "end.failed",
  category: "end",
  title: "Journey ends (not completed)",
  description: "Ends the journey without completing it, e.g. when time ran out.",
  icon: "CircleX",
  version: 1,
  terminal: true,
  schema: FailedConfig,
  defaults: { reason: "" },
  fields: [{ key: "reason", label: "Reason (for reports)", kind: "text" }],
  ports: () => [],
  execute: (ctx: ExecContext<z.infer<typeof FailedConfig>>) => ({
    kind: "end",
    status: "failed",
    detail: ctx.config.reason ? { reason: ctx.config.reason } : undefined,
  }),
});

/* ------------------------------------------------------------------ phase 3 */

export const consentPurposes = [
  "marketing_email",
  "marketing_sms",
  "marketing_whatsapp",
  "analytics",
] as const;

const ConsentConfig = z.object({ purpose: z.enum(consentPurposes) });

const consentCheck = live({
  type: "customer.consent",
  category: "customer",
  title: "Consent check",
  description:
    "Checks whether the customer currently allows a kind of marketing (given when they joined or later).",
  icon: "ShieldCheck",
  version: 1,
  schema: ConsentConfig,
  defaults: { purpose: "marketing_whatsapp" },
  fields: [
    {
      key: "purpose",
      label: "Consent to",
      kind: "select",
      options: [
        { value: "marketing_whatsapp", label: "WhatsApp marketing" },
        { value: "marketing_sms", label: "SMS marketing" },
        { value: "marketing_email", label: "Email marketing" },
        { value: "analytics", label: "Analytics" },
      ],
    },
  ],
  ports: () => YES_NO,
  execute: (ctx: ExecContext<z.infer<typeof ConsentConfig>>) =>
    branch(ctx.facts.consents.includes(ctx.config.purpose), { purpose: ctx.config.purpose }),
});

const UnlockConfig = z.object({
  rewardId: z.uuid({ error: "Choose a reward." }).toLowerCase(),
});

const unlockReward = live({
  type: "reward.unlock",
  category: "reward",
  title: "Unlock reward",
  description:
    "Gives the customer one of your rewards at no points cost. Stock, dates and per-customer limits still apply; if it isn't available the journey carries on.",
  icon: "LockOpen",
  version: 1,
  schema: UnlockConfig,
  defaults: { rewardId: "" },
  fields: [{ key: "rewardId", label: "Reward", kind: "reward" }],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof UnlockConfig>>) => ({
    kind: "next",
    port: "out",
    effects: [
      {
        kind: "unlock_reward",
        nodeId: ctx.nodeId,
        rewardId: ctx.config.rewardId,
      },
    ],
  }),
});

const ThankYouConfig = z.object({
  title: z.string().trim().min(1).max(80),
  message: z.string().trim().max(400),
});

const thankYou = live({
  type: "end.thank_you",
  category: "end",
  title: "Thank-you message",
  description: "Completes the journey and shows a closing message on the campaign page.",
  icon: "PartyPopper",
  version: 1,
  terminal: true,
  schema: ThankYouConfig,
  defaults: { title: "You did it!", message: "Thanks for taking part." },
  fields: [
    { key: "title", label: "Title", kind: "text" },
    { key: "message", label: "Message", kind: "text" },
  ],
  ports: () => [],
  execute: () => ({ kind: "end", status: "completed", detail: { thankYou: true } }),
});

/* ------------------------------------------------------------------ messages */

const PLACEHOLDER_LIST = `${MESSAGE_PLACEHOLDERS.slice(0, -1)
  .map((p) => `{{${p}}}`)
  .join(", ")} and {{${MESSAGE_PLACEHOLDERS.at(-1)}}}`;
const PLACEHOLDER_HELP = `You can use ${PLACEHOLDER_LIST}.`;
const CONSENT_NOTE =
  "Sent only to customers who agreed to this channel and haven't opted out; everyone else carries on without it.";

/** Message text: trimmed, bounded, and only the supported placeholders. */
const messageText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((t) => unknownPlaceholders(t).length === 0, {
      message: `Only ${PLACEHOLDER_LIST} can be used.`,
    });

const EmailConfig = z.object({ subject: messageText(120), body: messageText(2000) });

const sendEmail = live({
  type: "communication.email",
  category: "communication",
  title: "Email",
  description: `Sends an email with an unsubscribe link. ${CONSENT_NOTE}`,
  icon: "Mail",
  version: 1,
  schema: EmailConfig,
  defaults: {
    subject: "Your next stop at {{campaign}}",
    body: "Hi {{name}},\n\nThanks for joining {{campaign}}. Your next reward is waiting.",
  },
  fields: [
    { key: "subject", label: "Subject", kind: "text", help: PLACEHOLDER_HELP },
    { key: "body", label: "Message", kind: "text", multiline: true },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof EmailConfig>>) => ({
    kind: "next",
    port: "out",
    detail: { channel: "email" },
    effects: [
      {
        kind: "send_message",
        nodeId: ctx.nodeId,
        message: { channel: "email", subject: ctx.config.subject, body: ctx.config.body },
      },
    ],
  }),
});

const SmsConfig = z.object({ body: messageText(300) });

const sendSms = live({
  type: "communication.sms",
  category: "communication",
  title: "SMS",
  description: `Sends a text message with an opt-out link. ${CONSENT_NOTE}`,
  icon: "MessageSquare",
  version: 1,
  schema: SmsConfig,
  defaults: { body: "Hi {{name}}, your next {{campaign}} reward is waiting." },
  fields: [
    { key: "body", label: "Message", kind: "text", multiline: true, help: PLACEHOLDER_HELP },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof SmsConfig>>) => ({
    kind: "next",
    port: "out",
    detail: { channel: "sms" },
    effects: [
      {
        kind: "send_message",
        nodeId: ctx.nodeId,
        message: { channel: "sms", body: ctx.config.body },
      },
    ],
  }),
});

export const whatsappLanguages = ["en", "en_US", "hi", "ml", "ta", "kn"] as const;

const WhatsappConfig = z.object({
  template: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,64}$/, "Use the approved template's name (lowercase, digits, _)."),
  language: z.enum(whatsappLanguages),
  variables: z.array(messageText(100)).max(5),
});

const sendWhatsapp = live({
  type: "communication.whatsapp",
  category: "communication",
  title: "WhatsApp message",
  description: `Sends an approved WhatsApp template. ${CONSENT_NOTE}`,
  icon: "MessageCircle",
  version: 1,
  schema: WhatsappConfig,
  defaults: { template: "campaign_update", language: "en", variables: ["{{name}}"] },
  fields: [
    {
      key: "template",
      label: "Template name",
      kind: "text",
      placeholder: "campaign_update",
      help: "The name of a template approved in your WhatsApp Business account.",
    },
    {
      key: "language",
      label: "Template language",
      kind: "select",
      options: [
        { value: "en", label: "English" },
        { value: "en_US", label: "English (US)" },
        { value: "hi", label: "Hindi" },
        { value: "ml", label: "Malayalam" },
        { value: "ta", label: "Tamil" },
        { value: "kn", label: "Kannada" },
      ],
    },
    {
      key: "variables",
      label: "Template variables, in order",
      kind: "list",
      placeholder: "{{name}}",
      help: `Fills {{1}}, {{2}}… in the template. ${PLACEHOLDER_HELP}`,
    },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof WhatsappConfig>>) => ({
    kind: "next",
    port: "out",
    detail: { channel: "whatsapp" },
    effects: [
      {
        kind: "send_message",
        nodeId: ctx.nodeId,
        message: {
          channel: "whatsapp",
          template: ctx.config.template,
          language: ctx.config.language,
          variables: ctx.config.variables,
        },
      },
    ],
  }),
});

/* ------------------------------------------------------------------ phase 5: growth */

const SegmentConfig = z.object({
  segmentId: z.uuid({ error: "Choose a segment." }).toLowerCase(),
});

const segmentCondition = live({
  type: "condition.segment",
  category: "condition",
  title: "Customer segment",
  description:
    "Yes when the customer is in a saved segment (checked when the journey reaches this step).",
  icon: "Users",
  version: 1,
  schema: SegmentConfig,
  defaults: { segmentId: "" },
  fields: [
    {
      key: "segmentId",
      label: "Segment",
      kind: "segment",
      help: "Segments are saved under Customers → Segments. Archived segments match nobody.",
    },
  ],
  ports: () => YES_NO,
  execute: (ctx: ExecContext<z.infer<typeof SegmentConfig>>) =>
    branch((ctx.facts.segments ?? []).includes(ctx.config.segmentId), {
      segmentId: ctx.config.segmentId,
    }),
});

const Variant = z.object({
  label: z.string().trim().min(1, "Name the variant.").max(30),
  weight: z.number().int().min(1).max(100),
});

const AbTestConfig = z.object({
  name: z.string().trim().min(2, "Name the test.").max(60),
  variants: z
    .array(Variant)
    .min(2, "An A/B test needs at least two variants.")
    .max(VARIANT_IDS.length),
});

const abTest = live({
  type: "analytics.ab_test",
  category: "analytics",
  title: "A/B test",
  description:
    "Splits journeys at random between 2–4 variants so you can compare them. Each customer always gets the same variant.",
  icon: "Split",
  version: 1,
  schema: AbTestConfig,
  defaults: {
    name: "Test",
    variants: [
      { label: "A", weight: 50 },
      { label: "B", weight: 50 },
    ],
  },
  fields: [
    { key: "name", label: "Test name", kind: "text", placeholder: "Short vs long welcome" },
    {
      key: "variants",
      label: "Variants",
      kind: "variants",
      help: "The share of journeys for each variant. The first is the control the others are compared with.",
    },
  ],
  ports: (c) => c.variants.map((v, i) => ({ id: VARIANT_IDS[i]!, label: v.label })),
  check: (c) => {
    const labels = c.variants.map((v) => v.label.toLowerCase());
    const issues: { level: "error" | "warning"; message: string }[] = [];
    if (new Set(labels).size !== labels.length) {
      issues.push({ level: "error", message: "Give each variant a different name." });
    }
    const total = c.variants.reduce((a, v) => a + v.weight, 0);
    if (c.variants.some((v) => v.weight / total < 0.1)) {
      issues.push({
        level: "warning",
        message: "A variant gets under 10% of journeys; it will take a long time to compare.",
      });
    }
    return issues;
  },
  execute: (ctx: ExecContext<z.infer<typeof AbTestConfig>>) => {
    const subject = ctx.facts.customerId ?? ctx.event?.customerId;
    if (!subject) {
      return { kind: "end", status: "failed", detail: { error: "no customer to assign" } };
    }
    const v = assignVariant(
      subject,
      `${ctx.nodeId}:${ctx.config.name}`,
      ctx.config.variants.map((x) => x.weight),
    );
    return {
      kind: "next",
      port: v.id,
      detail: { test: ctx.config.name, variant: ctx.config.variants[v.index]!.label },
    };
  },
});

/* ------------------------------------------------------------------ phase 6 */

const PushConfig = z.object({
  title: messageText(60),
  body: messageText(200),
  url: z
    .string()
    .trim()
    .max(300)
    .refine((u) => u === "" || /^https:\/\/\S+$/i.test(u) || /^\/(?!\/)\S*$/.test(u), {
      message: "Use a page of this app (starting with /) or an https:// link.",
    }),
});

const sendPush = live({
  type: "communication.push",
  category: "communication",
  title: "Push notification",
  description:
    "Sends a browser notification to customers who turned notifications on for your organization (on their My rewards page). Everyone else carries on without it.",
  icon: "BellRing",
  version: 1,
  schema: PushConfig,
  defaults: {
    title: "{{campaign}}",
    body: "Hi {{name}}, your next reward is waiting.",
    url: "",
  },
  fields: [
    { key: "title", label: "Title", kind: "text", help: PLACEHOLDER_HELP },
    { key: "body", label: "Message", kind: "text", multiline: true },
    {
      key: "url",
      label: "Opens (optional)",
      kind: "text",
      placeholder: "/me",
      help: "A page of this app such as /me, or an https:// link. Empty opens My rewards.",
    },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof PushConfig>>) => ({
    kind: "next",
    port: "out",
    detail: { channel: "push" },
    effects: [
      {
        kind: "send_message",
        nodeId: ctx.nodeId,
        message: {
          channel: "push",
          title: ctx.config.title,
          body: ctx.config.body,
          ...(ctx.config.url && { url: ctx.config.url }),
        },
      },
    ],
  }),
});

const AddToSegmentConfig = z.object({
  segmentId: z.uuid({ error: "Choose a managed segment." }).toLowerCase(),
});

const addToSegment = live({
  type: "customer.segment",
  category: "customer",
  title: "Add to segment",
  description:
    "Adds the customer to one of your managed segments. Other steps and campaigns can then check it.",
  icon: "UserRoundPlus",
  version: 1,
  schema: AddToSegmentConfig,
  defaults: { segmentId: "" },
  fields: [
    {
      key: "segmentId",
      label: "Managed segment",
      kind: "segment",
      managedOnly: true,
      help: "Managed segments are filled by journeys. Create them under Customers → Segments.",
    },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof AddToSegmentConfig>>) => ({
    kind: "next",
    port: "out",
    detail: { segmentId: ctx.config.segmentId, action: "add" },
    effects: [
      {
        kind: "change_segment",
        nodeId: ctx.nodeId,
        segmentId: ctx.config.segmentId,
        action: "add",
      },
    ],
  }),
});

const optionalSegment = z.union([z.literal(""), z.uuid().toLowerCase()]);

const ChangeSegmentConfig = z.object({
  removeFrom: optionalSegment,
  addTo: optionalSegment,
});

const changeSegment = live({
  type: "automation.change_segment",
  category: "automation",
  title: "Change segment",
  description:
    "Moves the customer between managed segments: removes them from one, adds them to another, or both.",
  icon: "Shuffle",
  version: 1,
  schema: ChangeSegmentConfig,
  defaults: { removeFrom: "", addTo: "" },
  fields: [
    { key: "removeFrom", label: "Remove from", kind: "segment", managedOnly: true, optional: true },
    { key: "addTo", label: "Add to", kind: "segment", managedOnly: true, optional: true },
  ],
  ports: () => OUT,
  check: (c) => {
    if (!c.removeFrom && !c.addTo) {
      return [{ level: "error", message: "Choose a segment to remove from, add to, or both." }];
    }
    if (c.removeFrom && c.removeFrom === c.addTo) {
      return [{ level: "error", message: "Remove from and Add to are the same segment." }];
    }
    return [];
  },
  execute: (ctx: ExecContext<z.infer<typeof ChangeSegmentConfig>>) => {
    const effects: FlowEffect[] = [];
    if (ctx.config.removeFrom) {
      effects.push({
        kind: "change_segment",
        nodeId: ctx.nodeId,
        segmentId: ctx.config.removeFrom,
        action: "remove",
      });
    }
    if (ctx.config.addTo) {
      effects.push({
        kind: "change_segment",
        nodeId: ctx.nodeId,
        segmentId: ctx.config.addTo,
        action: "add",
      });
    }
    return {
      kind: "next",
      port: "out",
      detail: { removeFrom: ctx.config.removeFrom || null, addTo: ctx.config.addTo || null },
      effects,
    };
  },
});

const aiGoal = z.string().trim().min(10, "Describe the goal in a sentence.").max(300);
const aiFallback = z.enum(VARIANT_IDS);
const aiWaitMinutes = z.number().int().min(1).max(60);

const AiOption = z.object({
  label: z.string().trim().min(1, "Name the option.").max(40),
  description: z.string().trim().max(200),
});

const AiDecisionConfig = z.object({
  goal: aiGoal,
  options: z.array(AiOption).min(2, "Give the AI at least two options.").max(VARIANT_IDS.length),
  fallback: aiFallback,
  waitMinutes: aiWaitMinutes,
});

type Issue = { level: "error" | "warning"; message: string };

/** Shared checks: distinct option names and a fallback that exists. */
function aiOptionIssues(labels: string[], fallback: string): Issue[] {
  const issues: Issue[] = [];
  const lower = labels.map((l) => l.toLowerCase());
  if (new Set(lower).size !== lower.length) {
    issues.push({ level: "error", message: "Give each option a different name." });
  }
  if (VARIANT_IDS.indexOf(fallback as (typeof VARIANT_IDS)[number]) >= labels.length) {
    issues.push({ level: "error", message: "The fallback must be one of the options." });
  }
  return issues;
}

const optionIndex = (id: string) => VARIANT_IDS.indexOf(id as (typeof VARIANT_IDS)[number]);

/**
 * The request/answer cycle both AI steps share: on entry ask and wait; on the answer use the
 * choice; on an unusable answer, or when time runs out, use the organiser's fallback.
 */
function aiStep(
  ctx: ExecContext<{ waitMinutes: number; fallback: string }>,
  step: AiStepKind,
  optionCount: number,
  choose: (id: string, detail: Record<string, unknown>) => NodeResult,
): NodeResult {
  const ids: string[] = VARIANT_IDS.slice(0, optionCount);
  if (ctx.input.kind === "enter") {
    return {
      kind: "wait",
      wait: {
        kind: "event",
        eventTypes: [AI_DECIDED_EVENT],
        timeoutAt: new Date(ctx.now.getTime() + ctx.config.waitMinutes * 60_000).toISOString(),
      },
      effects: [{ kind: "request_ai", nodeId: ctx.nodeId, step, options: ids }],
      detail: { asked: "ai" },
    };
  }
  if (ctx.input.kind === "timer") {
    return choose(ctx.config.fallback, {
      option: ctx.config.fallback,
      by: "fallback",
      fallbackReason: "timeout",
    });
  }
  const m = ctx.input.event.metadata;
  if (m.nodeId !== ctx.nodeId) {
    return { kind: "wait", wait: ctx.wait!, detail: { ignored: ctx.input.event.id } };
  }
  const choice = typeof m.choice === "string" ? m.choice : null;
  if (choice && ids.includes(choice)) {
    return choose(choice, {
      option: choice,
      by: "ai",
      ...(typeof m.reason === "string" && { reason: m.reason }),
      ...(typeof m.model === "string" && { model: m.model }),
    });
  }
  return choose(ctx.config.fallback, {
    option: ctx.config.fallback,
    by: "fallback",
    fallbackReason: typeof m.fallbackReason === "string" ? m.fallbackReason : "invalid_answer",
  });
}

const aiDecision = live({
  type: "ai.decision",
  category: "ai",
  title: "AI decision",
  description:
    "The AI picks one of the paths you wrote for each customer, from counts, tags and segments only (never names or contact details). If it can't answer in time, the fallback path is used.",
  icon: "BrainCircuit",
  version: 1,
  schema: AiDecisionConfig,
  defaults: {
    goal: "Bring the customer back for another visit.",
    options: [
      { label: "Bonus points", description: "Offer extra points for the next visit." },
      { label: "Reminder", description: "A friendly reminder without an offer." },
    ],
    fallback: "a",
    waitMinutes: 5,
  },
  fields: [
    {
      key: "goal",
      label: "Goal",
      kind: "text",
      multiline: true,
      help: "What the AI should aim for when it chooses.",
    },
    {
      key: "options",
      label: "Paths the AI can choose",
      kind: "ai_options",
      help: "2–4 paths; each becomes an output to connect. The AI sees their names and descriptions.",
    },
    {
      key: "fallback",
      label: "Fallback path",
      kind: "ai_fallback",
      help: "Used when AI isn't set up, is busy, gives an unusable answer or takes too long.",
    },
    { key: "waitMinutes", label: "Wait for the AI (minutes)", kind: "number", min: 1, max: 60 },
  ],
  ports: (c) => c.options.map((o, i) => ({ id: VARIANT_IDS[i]!, label: o.label })),
  listensTo: [AI_DECIDED_EVENT],
  check: (c) =>
    aiOptionIssues(
      c.options.map((o) => o.label),
      c.fallback,
    ),
  execute: (ctx: ExecContext<z.infer<typeof AiDecisionConfig>>) =>
    aiStep(ctx, "decision", ctx.config.options.length, (id, detail) => ({
      kind: "next",
      port: id,
      detail: { ...detail, choice: ctx.config.options[optionIndex(id)]?.label },
    })),
});

const AiVariant = z.object({
  label: z.string().trim().min(1, "Name the version.").max(40),
  /** Email subject or push title; unused for SMS. */
  subject: z.string().trim().max(120),
  body: z.string().trim().min(1, "Write the message.").max(2000),
});

export const personalisedChannels = ["sms", "email", "push"] as const;

const AiPersonalizationConfig = z.object({
  goal: aiGoal,
  channel: z.enum(personalisedChannels),
  variants: z.array(AiVariant).min(2, "Write at least two versions.").max(VARIANT_IDS.length),
  fallback: aiFallback,
  waitMinutes: aiWaitMinutes,
});
type AiPersonalizationConfig = z.infer<typeof AiPersonalizationConfig>;

/** Per-channel limits: email needs a subject, push a title (both in `subject`). */
function variantIssues(c: AiPersonalizationConfig): Issue[] {
  const issues: Issue[] = [];
  const max = { email: 2000, sms: 300, push: 200 }[c.channel];
  const allowed = PLACEHOLDER_LIST;
  c.variants.forEach((v, i) => {
    const name = v.label || `Version ${i + 1}`;
    if (v.body.length > max) {
      issues.push({
        level: "error",
        message: `${name}: keep the message under ${max} characters.`,
      });
    }
    if (c.channel !== "sms" && !v.subject) {
      issues.push({
        level: "error",
        message: `${name}: add a ${c.channel === "email" ? "subject" : "title"}.`,
      });
    }
    if (c.channel === "push" && v.subject.length > 60) {
      issues.push({ level: "error", message: `${name}: keep the title under 60 characters.` });
    }
    if (unknownPlaceholders(`${v.subject} ${v.body}`).length) {
      issues.push({ level: "error", message: `${name}: only ${allowed} can be used.` });
    }
  });
  return issues;
}

function variantMessage(c: AiPersonalizationConfig, id: string): OutgoingMessage {
  const v = c.variants[optionIndex(id)] ?? c.variants[0]!;
  if (c.channel === "email") return { channel: "email", subject: v.subject, body: v.body };
  if (c.channel === "push") return { channel: "push", title: v.subject, body: v.body };
  return { channel: "sms", body: v.body };
}

const aiPersonalization = live({
  type: "ai.personalization",
  category: "ai",
  title: "AI personalised message",
  description:
    "You write 2–4 versions of a message; the AI picks the one that suits each customer, from counts, tags and segments only. It never writes or changes the text. Consent rules apply as for any message.",
  icon: "Wand2",
  version: 1,
  schema: AiPersonalizationConfig,
  defaults: {
    goal: "Get the customer to visit one more shop.",
    channel: "sms",
    variants: [
      {
        label: "Points",
        subject: "",
        body: "Hi {{name}}, earn bonus points at {{campaign}} today.",
      },
      {
        label: "Reward",
        subject: "",
        body: "Hi {{name}}, one more visit unlocks your {{campaign}} reward.",
      },
    ],
    fallback: "a",
    waitMinutes: 5,
  },
  fields: [
    { key: "goal", label: "Goal", kind: "text", multiline: true },
    {
      key: "channel",
      label: "Send as",
      kind: "select",
      options: [
        { value: "sms", label: "SMS" },
        { value: "email", label: "Email" },
        { value: "push", label: "Push notification" },
      ],
    },
    {
      key: "variants",
      label: "Message versions",
      kind: "message_variants",
      help: `The AI chooses one; it never edits them. ${PLACEHOLDER_HELP}`,
    },
    {
      key: "fallback",
      label: "Fallback version",
      kind: "ai_fallback",
      help: "Sent when AI isn't set up, is busy, gives an unusable answer or takes too long.",
    },
    { key: "waitMinutes", label: "Wait for the AI (minutes)", kind: "number", min: 1, max: 60 },
  ],
  ports: () => OUT,
  listensTo: [AI_DECIDED_EVENT],
  check: (c) => [
    ...aiOptionIssues(
      c.variants.map((v) => v.label),
      c.fallback,
    ),
    ...variantIssues(c),
  ],
  execute: (ctx: ExecContext<AiPersonalizationConfig>) =>
    aiStep(ctx, "personalization", ctx.config.variants.length, (id, detail) => ({
      kind: "next",
      port: "out",
      detail: {
        ...detail,
        channel: ctx.config.channel,
        version: ctx.config.variants[optionIndex(id)]?.label,
      },
      effects: [
        { kind: "send_message", nodeId: ctx.nodeId, message: variantMessage(ctx.config, id) },
      ],
    })),
});

/* ------------------------------------------------------------------ phase 7: AI segmentation and campaign recommendation */

const AiSegmentationConfig = z.object({
  goal: aiGoal,
  /** 2–4 managed segments the AI chooses between ("" while the organiser hasn't picked yet). */
  segmentIds: z.array(optionalSegment).min(2).max(VARIANT_IDS.length),
  /** Take the customer out of the other listed segments, so they end up in exactly one. */
  exclusive: z.boolean(),
  fallback: aiFallback,
  waitMinutes: aiWaitMinutes,
});
type AiSegmentationConfig = z.infer<typeof AiSegmentationConfig>;

const aiSegmentation = live({
  type: "ai.segmentation",
  category: "ai",
  title: "AI segmentation",
  description:
    "The AI places each customer in one of 2–4 segments you list (segments filled by journeys), from counts, tags and segments only. It never creates segments. If it can't answer in time, the fallback segment is used.",
  icon: "Sparkles",
  version: 1,
  schema: AiSegmentationConfig,
  defaults: {
    goal: "Group customers by how engaged they are, so later steps can treat them differently.",
    segmentIds: ["", ""],
    exclusive: true,
    fallback: "a",
    waitMinutes: 5,
  },
  fields: [
    { key: "goal", label: "Goal", kind: "text", multiline: true },
    {
      key: "segmentIds",
      label: "Segments the AI can choose",
      kind: "segments",
      help: "2–4 segments filled by journeys. The AI sees their names.",
    },
    {
      key: "exclusive",
      label: "Remove the customer from the other listed segments",
      kind: "boolean",
    },
    {
      key: "fallback",
      label: "Fallback segment",
      kind: "ai_fallback",
      help: "Used when AI isn't set up, is busy, gives an unusable answer or takes too long.",
    },
    { key: "waitMinutes", label: "Wait for the AI (minutes)", kind: "number", min: 1, max: 60 },
  ],
  ports: () => OUT,
  listensTo: [AI_DECIDED_EVENT],
  check: (c) => {
    const issues: Issue[] = [];
    if (c.segmentIds.some((id) => !id)) {
      issues.push({ level: "error", message: "Choose a segment in every row." });
    }
    const picked = c.segmentIds.filter(Boolean);
    if (new Set(picked).size !== picked.length) {
      issues.push({ level: "error", message: "List each segment only once." });
    }
    if (optionIndex(c.fallback) >= c.segmentIds.length) {
      issues.push({ level: "error", message: "The fallback must be one of the segments." });
    }
    return issues;
  },
  execute: (ctx: ExecContext<AiSegmentationConfig>) =>
    aiStep(ctx, "segmentation", ctx.config.segmentIds.length, (id, detail) => {
      const chosen = ctx.config.segmentIds[optionIndex(id)] ?? "";
      const effects: FlowEffect[] = [];
      if (ctx.config.exclusive) {
        for (const other of ctx.config.segmentIds) {
          if (other && other !== chosen) {
            effects.push({
              kind: "change_segment",
              nodeId: ctx.nodeId,
              segmentId: other,
              action: "remove",
            });
          }
        }
      }
      if (chosen) {
        effects.push({
          kind: "change_segment",
          nodeId: ctx.nodeId,
          segmentId: chosen,
          action: "add",
        });
      }
      return {
        kind: "next",
        port: "out",
        detail: { ...detail, segmentId: chosen || null },
        effects,
      };
    }),
});

const AiCampaignOption = z.object({
  campaignId: z.union([z.literal(""), uuid]),
  /** The organiser's short name for this path. */
  label: z.string().trim().min(1, "Name the option.").max(40),
  /** Why or when to recommend it, for the AI. */
  note: z.string().trim().max(200),
});

const AiRecommendationConfig = z.object({
  goal: aiGoal,
  campaigns: z
    .array(AiCampaignOption)
    .min(2, "List at least two campaigns.")
    .max(VARIANT_IDS.length),
  fallback: aiFallback,
  waitMinutes: aiWaitMinutes,
});
type AiRecommendationConfig = z.infer<typeof AiRecommendationConfig>;

const aiRecommendation = live({
  type: "ai.recommendation",
  category: "ai",
  title: "AI campaign recommendation",
  description:
    "The AI picks which of 2–4 of your campaigns to recommend next, from counts, tags, segments and whether the customer already joined each one. Each campaign is a path: connect it to a message or reward.",
  icon: "Lightbulb",
  version: 1,
  schema: AiRecommendationConfig,
  defaults: {
    goal: "Recommend the campaign this customer is most likely to enjoy next.",
    campaigns: [
      { campaignId: "", label: "Option A", note: "" },
      { campaignId: "", label: "Option B", note: "" },
    ],
    fallback: "a",
    waitMinutes: 5,
  },
  fields: [
    { key: "goal", label: "Goal", kind: "text", multiline: true },
    {
      key: "campaigns",
      label: "Campaigns the AI can recommend",
      kind: "ai_campaigns",
      help: "2–4 campaigns; each becomes an output. The AI sees their names and your notes.",
    },
    {
      key: "fallback",
      label: "Fallback campaign",
      kind: "ai_fallback",
      help: "Used when AI isn't set up, is busy, gives an unusable answer or takes too long.",
    },
    { key: "waitMinutes", label: "Wait for the AI (minutes)", kind: "number", min: 1, max: 60 },
  ],
  ports: (c) => c.campaigns.map((o, i) => ({ id: VARIANT_IDS[i]!, label: o.label })),
  listensTo: [AI_DECIDED_EVENT],
  check: (c) => {
    const issues = aiOptionIssues(
      c.campaigns.map((o) => o.label),
      c.fallback,
    );
    if (c.campaigns.some((o) => !o.campaignId)) {
      issues.push({ level: "error", message: "Choose a campaign in every row." });
    }
    const picked = c.campaigns.map((o) => o.campaignId).filter(Boolean);
    if (new Set(picked).size !== picked.length) {
      issues.push({ level: "error", message: "List each campaign only once." });
    }
    return issues;
  },
  execute: (ctx: ExecContext<AiRecommendationConfig>) =>
    aiStep(ctx, "recommendation", ctx.config.campaigns.length, (id, detail) => ({
      kind: "next",
      port: id,
      detail: {
        ...detail,
        choice: ctx.config.campaigns[optionIndex(id)]?.label,
        campaignId: ctx.config.campaigns[optionIndex(id)]?.campaignId || null,
      },
    })),
});

/* ------------------------------------------------------------------ more triggers */

// Every trigger starts a journey only for someone who joined the campaign and has no journey in
// it yet: one journey per participant, whatever starts it.

const QrScanConfig = z.object({ checkpointIds: z.array(uuid).max(100) });

const qrScan = live({
  type: "trigger.qr_scan",
  category: "trigger",
  title: "Check-in QR scan",
  description:
    "Starts when a participant scans a shop's check-in QR code and the visit is verified.",
  icon: "QrCode",
  version: 1,
  trigger: { eventTypes: ["visit.verified"] },
  acceptsStart: (c: z.infer<typeof QrScanConfig>, event) =>
    c.checkpointIds.length === 0 || c.checkpointIds.includes(String(event.metadata.checkpointId)),
  schema: QrScanConfig,
  defaults: { checkpointIds: [] },
  fields: [
    {
      key: "checkpointIds",
      label: "Only these checkpoints",
      kind: "checkpoints",
      help: "Leave empty to start on a check-in anywhere in the campaign.",
    },
  ],
  ports: () => OUT,
  execute: (ctx) => ({
    kind: "next",
    port: "out",
    detail: { checkpointId: ctx.event?.metadata.checkpointId ?? null },
  }),
});

const manualStart = live({
  type: "trigger.manual",
  category: "trigger",
  title: "Manual start",
  description: "Your team starts the journey for people who joined: everyone or one segment.",
  icon: "Hand",
  version: 1,
  trigger: { eventTypes: ["flow.manual_start"] },
  schema: z.object({}).strict(),
  defaults: {},
  fields: [],
  ports: () => OUT,
  execute: () => ({ kind: "next", port: "out" }),
});

const ScheduledConfig = z.object({
  startAt: z.union([z.literal(""), z.iso.datetime({ offset: true })]),
  segmentId: optionalSegment,
});

const scheduled = live({
  type: "trigger.scheduled",
  category: "trigger",
  title: "Scheduled",
  description: "Starts at a set time for everyone who joined, or for one segment.",
  icon: "CalendarClock",
  version: 1,
  trigger: { eventTypes: ["flow.scheduled_start"] },
  schema: ScheduledConfig,
  defaults: { startAt: "", segmentId: "" },
  fields: [
    {
      key: "startAt",
      label: "Start at",
      kind: "datetime",
      help: "In your local time. If it has passed when you publish, the journey starts right away.",
    },
    {
      key: "segmentId",
      label: "Only this segment",
      kind: "segment",
      optional: true,
      help: "Leave empty to start for everyone who joined.",
    },
  ],
  ports: () => OUT,
  check: (c) => (c.startAt ? [] : [{ level: "error", message: "Choose when the journey starts." }]),
  execute: () => ({ kind: "next", port: "out" }),
});

const webhookStart = live({
  type: "trigger.webhook",
  category: "trigger",
  title: "Webhook",
  description: "Starts when your own system calls this journey's webhook with its secret key.",
  icon: "Webhook",
  version: 1,
  trigger: { eventTypes: ["flow.webhook"] },
  schema: z.object({}).strict(),
  defaults: {},
  fields: [],
  ports: () => OUT,
  execute: () => ({ kind: "next", port: "out" }),
});

const PurchaseConfig = z.object({ minAmount: z.number().min(0).max(1_000_000) });

const purchase = live({
  type: "trigger.purchase",
  category: "trigger",
  title: "Purchase",
  description: "Starts when your shop system reports a purchase through this journey's webhook.",
  icon: "ShoppingBag",
  version: 1,
  trigger: { eventTypes: ["purchase.recorded"] },
  acceptsStart: (c: z.infer<typeof PurchaseConfig>, event) =>
    Number(event.metadata.amount) >= c.minAmount,
  schema: PurchaseConfig,
  defaults: { minAmount: 0 },
  fields: [
    {
      key: "minAmount",
      label: "Minimum amount",
      kind: "number",
      min: 0,
      max: 1_000_000,
      help: "0 starts on any purchase. Amounts are in the currency your system sends.",
    },
  ],
  ports: () => OUT,
  execute: (ctx) => ({
    kind: "next",
    port: "out",
    detail: {
      amount: ctx.event?.metadata.amount ?? null,
      currency: ctx.event?.metadata.currency ?? null,
    },
  }),
});

/* ------------------------------------------------------------------ phase 9: rewards and codes */

/**
 * Reward steps for one kind of reward. They issue one of the organization's rewards like
 * "Unlock reward" (stock, dates and per-customer limits still apply) but only of the listed
 * types; a reward of another type is recorded as unavailable and the journey carries on.
 */
export const REWARD_STEP_TYPES = {
  "reward.coupon": ["discount_coupon", "sponsor"],
  "reward.discount": ["discount_coupon"],
  "reward.gift": ["physical_gift"],
  "reward.voucher": ["digital"],
} as const satisfies Record<string, readonly string[]>;

function typedReward(
  type: keyof typeof REWARD_STEP_TYPES,
  title: string,
  description: string,
  icon: string,
  fieldLabel: string,
) {
  const rewardTypes = [...REWARD_STEP_TYPES[type]];
  return live({
    type,
    category: "reward",
    title,
    description,
    icon,
    version: 1,
    schema: UnlockConfig,
    defaults: { rewardId: "" },
    fields: [{ key: "rewardId", label: fieldLabel, kind: "reward", rewardTypes }],
    ports: () => OUT,
    execute: (ctx: ExecContext<z.infer<typeof UnlockConfig>>) => ({
      kind: "next",
      port: "out",
      effects: [
        { kind: "unlock_reward", nodeId: ctx.nodeId, rewardId: ctx.config.rewardId, rewardTypes },
      ],
    }),
  });
}

const coupon = typedReward(
  "reward.coupon",
  "Coupon",
  "Gives one of your discount or sponsor coupons. The customer shows its code in a shop, or your till reports it with a purchase.",
  "TicketPercent",
  "Coupon",
);
const discount = typedReward(
  "reward.discount",
  "Discount",
  "Gives a percent or amount off the next purchase (one of your discount coupons). It is used when staff redeem it or your till reports its code with a purchase.",
  "Percent",
  "Discount coupon",
);
const gift = typedReward(
  "reward.gift",
  "Gift",
  "Gives one of your physical gifts, collected in a shop with its code.",
  "Gift",
  "Gift",
);
const voucher = typedReward(
  "reward.voucher",
  "Digital voucher",
  "Gives one of your digital rewards; the customer gets a unique code in their wallet.",
  "Wallet",
  "Digital reward",
);

const PrizeRedemptionConfig = z.object({
  rewardId: z.uuid({ error: "Choose a reward." }).toLowerCase(),
  timeoutHours: z.number().int().min(1).max(2160),
});

const prizeRedemption = live({
  type: "reward.prize_redemption",
  category: "reward",
  title: "Prize redemption",
  description:
    "Waits until staff hand over a reward an earlier step in this journey gave out, then carries on.",
  icon: "PackageCheck",
  version: 1,
  schema: PrizeRedemptionConfig,
  defaults: { rewardId: "", timeoutHours: 168 },
  fields: [
    {
      key: "rewardId",
      label: "Reward",
      kind: "reward",
      help: "The reward a step before this one gives out.",
    },
    {
      key: "timeoutHours",
      label: "Give up after (hours)",
      kind: "number",
      min: 1,
      max: 2160,
      help: "Then the journey takes 'Not redeemed'.",
    },
  ],
  ports: () => [
    { id: "redeemed", label: "Redeemed" },
    { id: "not_redeemed", label: "Not redeemed" },
  ],
  listensTo: ["reward.redeemed"],
  execute: (ctx: ExecContext<z.infer<typeof PrizeRedemptionConfig>>): NodeResult => {
    const c = ctx.config;
    if (ctx.input.kind === "timer") {
      return { kind: "next", port: "not_redeemed", detail: { reason: "timed_out" } };
    }
    if (ctx.input.kind === "event") {
      if (ctx.input.event.metadata.rewardId === c.rewardId) {
        return { kind: "next", port: "redeemed" };
      }
      return { kind: "wait", wait: ctx.wait!, detail: { ignored: ctx.input.event.id } };
    }
    const claims = (ctx.facts.rewardClaims ?? []).filter((r) => r.rewardId === c.rewardId);
    if (claims.some((r) => r.status === "redeemed")) return { kind: "next", port: "redeemed" };
    // "pending": given out earlier in this same pass; the database hasn't issued it yet. If it
    // turns out unavailable, the wait times out to "Not redeemed".
    if (!claims.some((r) => r.status === "claimed" || r.status === "pending")) {
      return {
        kind: "next",
        port: "not_redeemed",
        detail: { reason: claims.length ? "closed" : "not_given" },
      };
    }
    return {
      kind: "wait",
      wait: {
        kind: "event",
        eventTypes: ["reward.redeemed"],
        timeoutAt: new Date(ctx.now.getTime() + hours(c.timeoutHours)).toISOString(),
      },
    };
  },
});

const CODE_PREFIX = /^[A-Z0-9]{0,8}$/;
const UniqueCodeConfig = z.object({
  prefix: z.string().trim().toUpperCase().regex(CODE_PREFIX, "Use up to 8 letters A-Z and digits."),
});

const uniqueCode = live({
  type: "automation.unique_code",
  category: "automation",
  title: "Generate code",
  description:
    "Creates a code unique to this customer, e.g. FEST-7K2M9QXA. Later messages can include it with {{code}}.",
  icon: "Hash",
  version: 1,
  schema: UniqueCodeConfig,
  defaults: { prefix: "" },
  fields: [
    {
      key: "prefix",
      label: "Starts with (optional)",
      kind: "text",
      placeholder: "FEST",
      help: "Up to 8 letters and digits. Created once per journey, even on retries.",
    },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof UniqueCodeConfig>>) => ({
    kind: "next",
    port: "out",
    effects: [{ kind: "generate_code", nodeId: ctx.nodeId, prefix: ctx.config.prefix }],
  }),
});

const WaitUntilConfig = z.object({
  until: z.union([z.literal(""), z.iso.datetime({ offset: true })]),
});

const waitUntil = live({
  type: "automation.schedule",
  category: "automation",
  title: "Wait until",
  description:
    "Pauses the journey until a date and time. Customers who arrive later go straight on.",
  icon: "CalendarClock",
  version: 1,
  schema: WaitUntilConfig,
  defaults: { until: "" },
  fields: [{ key: "until", label: "Wait until", kind: "datetime", help: "In your local time." }],
  ports: () => OUT,
  check: (c) => (c.until ? [] : [{ level: "error", message: "Choose when to carry on." }]),
  execute: (ctx: ExecContext<z.infer<typeof WaitUntilConfig>>): NodeResult => {
    if (ctx.input.kind === "timer") return { kind: "next", port: "out" };
    const until = ctx.config.until ? new Date(ctx.config.until) : ctx.now;
    if (until.getTime() <= ctx.now.getTime()) {
      return { kind: "next", port: "out", detail: { late: true } };
    }
    return {
      kind: "wait",
      wait: { kind: "time", until: until.toISOString() },
      detail: { until: until.toISOString() },
    };
  },
});

const PurchaseStatusConfig = z.object({
  minPurchases: z.number().int().min(1).max(1000),
  waitHours: z.number().int().min(0).max(2160),
});

const purchaseStatus = live({
  type: "condition.purchase_status",
  category: "condition",
  title: "Purchase status",
  description:
    "Splits on whether the customer bought in this campaign, as reported by your shop system. Can wait a while for a purchase.",
  icon: "Receipt",
  version: 1,
  schema: PurchaseStatusConfig,
  defaults: { minPurchases: 1, waitHours: 0 },
  fields: [
    { key: "minPurchases", label: "At least (purchases)", kind: "number", min: 1, max: 1000 },
    {
      key: "waitHours",
      label: "Wait for a purchase (hours)",
      kind: "number",
      min: 0,
      max: 2160,
      help: "0 decides right away. Otherwise the journey waits up to this long before 'Didn't buy'.",
    },
  ],
  ports: () => [
    { id: "yes", label: "Bought" },
    { id: "no", label: "Didn't buy" },
  ],
  listensTo: ["purchase.recorded"],
  execute: (ctx: ExecContext<z.infer<typeof PurchaseStatusConfig>>): NodeResult => {
    const c = ctx.config;
    const count = ctx.facts.purchases ?? 0;
    if (ctx.input.kind === "timer") return branch(false, { purchases: count });
    if (count >= c.minPurchases) return branch(true, { purchases: count });
    if (ctx.input.kind === "event") {
      return { kind: "wait", wait: ctx.wait!, detail: { purchases: count } };
    }
    if (c.waitHours === 0) return branch(false, { purchases: count });
    return {
      kind: "wait",
      wait: {
        kind: "event",
        eventTypes: ["purchase.recorded"],
        timeoutAt: new Date(ctx.now.getTime() + hours(c.waitHours)).toISOString(),
      },
      detail: { purchases: count },
    };
  },
});

const RevenueConfig = z
  .object({
    source: z.enum(["purchase", "fixed"]),
    amount: z.number().min(0).max(100_000_000),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code, e.g. INR."),
  })
  .refine((c) => c.source === "purchase" || c.amount > 0, {
    message: "Enter the amount to record.",
    path: ["amount"],
  });

const trackRevenue = live({
  type: "analytics.revenue",
  category: "analytics",
  title: "Track revenue",
  description:
    "Records revenue for campaign analytics: the purchase that moved the journey here, or a fixed amount.",
  icon: "IndianRupee",
  version: 1,
  schema: RevenueConfig,
  defaults: { source: "purchase", amount: 0, currency: "INR" },
  fields: [
    {
      key: "source",
      label: "Amount",
      kind: "select",
      options: [
        { value: "purchase", label: "The purchase just reported" },
        { value: "fixed", label: "A fixed amount" },
      ],
      help: "'The purchase' works after a Purchase trigger or a Purchase status step that waited for one; otherwise nothing is recorded.",
    },
    { key: "amount", label: "Fixed amount", kind: "number", min: 0, max: 100_000_000 },
    { key: "currency", label: "Currency (fixed amount)", kind: "text", placeholder: "INR" },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof RevenueConfig>>): NodeResult => {
    const c = ctx.config;
    if (c.source === "fixed") {
      return {
        kind: "next",
        port: "out",
        effects: [
          { kind: "track_revenue", nodeId: ctx.nodeId, amount: c.amount, currency: c.currency },
        ],
        detail: { amount: c.amount, currency: c.currency },
      };
    }
    const e = ctx.event;
    const amount = e?.type === "purchase.recorded" ? Number(e.metadata.amount) : NaN;
    const currency =
      typeof e?.metadata.currency === "string" && /^[A-Z]{3}$/.test(e.metadata.currency)
        ? e.metadata.currency
        : c.currency;
    if (!Number.isFinite(amount) || amount < 0 || amount > 100_000_000) {
      return { kind: "next", port: "out", detail: { skipped: "no_purchase" } };
    }
    return {
      kind: "next",
      port: "out",
      effects: [
        {
          kind: "track_revenue",
          nodeId: ctx.nodeId,
          amount,
          currency,
          ...(typeof e?.metadata.orderId === "string" ? { orderId: e.metadata.orderId } : {}),
        },
      ],
      detail: { amount, currency },
    };
  },
});

/* ------------------------------------------------------------------ phase 10: automation & outputs */

/** The event the worker emits once a "Webhook request" step's call succeeded or gave up. */
export const WEBHOOK_DONE_EVENT = "flow.webhook_done";
/** The event the database emits when a journey completes (any campaign). */
export const RUN_COMPLETED_EVENT = "flow_run.completed";

const EVENT_NAME = /^[a-z0-9][a-z0-9_.-]{1,59}$/;
const TAG = /^[a-z0-9][a-z0-9_-]{0,39}$/;

const WebhookRequestConfig = z.object({
  url: z
    .string()
    .trim()
    .max(500)
    .superRefine((u, ctx) => {
      const problem = webhookUrlProblem(u);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
  event: z
    .string()
    .trim()
    .regex(EVENT_NAME, "Use 2-60 lower-case letters, digits, '.', '-' or '_'."),
  includeContact: z.boolean(),
  timeoutMinutes: z.number().int().min(1).max(60),
});

const webhookRequest = live({
  type: "automation.webhook_request",
  category: "automation",
  title: "Webhook request",
  description:
    "Sends a signed POST to your system (https only), then carries on with 'Delivered' or 'Failed'. Failed calls are retried.",
  icon: "Send",
  version: 1,
  schema: WebhookRequestConfig,
  defaults: { url: "", event: "journey.step", includeContact: false, timeoutMinutes: 10 },
  fields: [
    {
      key: "url",
      label: "Address",
      kind: "text",
      placeholder: "https://example.com/engage-hook",
      help: "Your system checks the Engage-Signature header with this campaign's signing secret.",
    },
    {
      key: "event",
      label: "Event name",
      kind: "text",
      placeholder: "journey.step",
      help: "Sent as 'event' so your system knows which step called it.",
    },
    {
      key: "includeContact",
      label: "Include name, email and phone",
      kind: "boolean",
      help: "Off: only the customer's id and profile fields are sent.",
    },
    {
      key: "timeoutMinutes",
      label: "Give up after (minutes)",
      kind: "number",
      min: 1,
      max: 60,
      help: "Then the journey takes 'Failed'.",
    },
  ],
  ports: () => [
    { id: "delivered", label: "Delivered" },
    { id: "failed", label: "Failed" },
  ],
  listensTo: [WEBHOOK_DONE_EVENT],
  execute: (ctx: ExecContext<z.infer<typeof WebhookRequestConfig>>): NodeResult => {
    const c = ctx.config;
    if (ctx.input.kind === "timer") {
      return { kind: "next", port: "failed", detail: { reason: "timed_out" } };
    }
    if (ctx.input.kind === "event") {
      const m = ctx.input.event.metadata;
      if (m.nodeId !== ctx.nodeId) {
        return { kind: "wait", wait: ctx.wait!, detail: { ignored: ctx.input.event.id } };
      }
      const status = typeof m.status === "number" ? m.status : null;
      return m.ok === true
        ? { kind: "next", port: "delivered", detail: { status } }
        : {
            kind: "next",
            port: "failed",
            detail: { status, reason: typeof m.reason === "string" ? m.reason : "failed" },
          };
    }
    return {
      kind: "wait",
      wait: {
        kind: "event",
        eventTypes: [WEBHOOK_DONE_EVENT],
        timeoutAt: new Date(ctx.now.getTime() + c.timeoutMinutes * 60_000).toISOString(),
      },
      effects: [
        {
          kind: "call_webhook",
          nodeId: ctx.nodeId,
          url: c.url,
          event: c.event,
          includeContact: c.includeContact,
        },
      ],
    };
  },
});

const UpdateCustomerConfig = z
  .object({
    set: z.array(z.object({ key: attributeKey, value: attributeValue })).max(5),
    removeTags: z
      .array(z.string().trim().regex(TAG, "Tags use a-z, 0-9, '-' and '_' (max 40)"))
      .max(10),
  })
  .refine((c) => c.set.length + c.removeTags.length > 0, {
    message: "Set a profile field or remove a tag.",
    path: ["set"],
  })
  .refine((c) => new Set(c.set.map((r) => r.key)).size === c.set.length, {
    message: "Each profile field can be set once.",
    path: ["set"],
  });

const updateCustomer = live({
  type: "automation.update_customer",
  category: "automation",
  title: "Update customer",
  description:
    "Sets profile fields such as tier or favourite shop, or removes tags. If / Else and webhooks can use the fields.",
  icon: "UserPen",
  version: 1,
  schema: UpdateCustomerConfig,
  defaults: { set: [{ key: "tier", value: "" }], removeTags: [] },
  fields: [
    {
      key: "set",
      label: "Profile fields",
      kind: "attributes",
      help: "Up to 5. An empty value clears the field. Names and contact details can't be changed here.",
    },
    { key: "removeTags", label: "Remove tags (optional)", kind: "list", placeholder: "lapsed" },
  ],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof UpdateCustomerConfig>>) => ({
    kind: "next",
    port: "out",
    effects: [
      {
        kind: "update_customer",
        nodeId: ctx.nodeId,
        set: ctx.config.set,
        removeTags: ctx.config.removeTags,
      },
    ],
  }),
});

const CampaignCompletionConfig = z.object({
  campaignId: z.uuid({ error: "Choose a campaign." }).toLowerCase(),
  waitHours: z.number().int().min(0).max(2160),
});

const campaignCompletion = live({
  type: "condition.campaign_completion",
  category: "condition",
  title: "Campaign completed",
  description:
    "Splits on whether the customer completed the journey of another of your campaigns. Can wait for it.",
  icon: "CheckCheck",
  version: 1,
  schema: CampaignCompletionConfig,
  defaults: { campaignId: "", waitHours: 0 },
  fields: [
    { key: "campaignId", label: "Campaign", kind: "campaign" },
    {
      key: "waitHours",
      label: "Wait for it (hours)",
      kind: "number",
      min: 0,
      max: 2160,
      help: "0 decides right away. Otherwise the journey waits up to this long before 'Not completed'.",
    },
  ],
  ports: () => [
    { id: "yes", label: "Completed" },
    { id: "no", label: "Not completed" },
  ],
  listensTo: [RUN_COMPLETED_EVENT],
  execute: (ctx: ExecContext<z.infer<typeof CampaignCompletionConfig>>): NodeResult => {
    const c = ctx.config;
    if (ctx.input.kind === "timer") return branch(false, { reason: "timed_out" });
    if (ctx.input.kind === "event") {
      if (ctx.input.event.campaignId === c.campaignId) return branch(true);
      return { kind: "wait", wait: ctx.wait!, detail: { ignored: ctx.input.event.id } };
    }
    if ((ctx.facts.completedCampaigns ?? []).includes(c.campaignId)) return branch(true);
    if (c.waitHours === 0) return branch(false);
    return {
      kind: "wait",
      wait: {
        kind: "event",
        eventTypes: [RUN_COMPLETED_EVENT],
        timeoutAt: new Date(ctx.now.getTime() + hours(c.waitHours)).toISOString(),
      },
    };
  },
});

const EngagementConfig = z.object({ name: z.string().trim().min(2).max(60) });

const trackEngagement = live({
  type: "analytics.engagement",
  category: "analytics",
  title: "Track engagement",
  description:
    "Records a named engagement, such as 'Opened the map', for campaign analytics. Counted once per journey.",
  icon: "Activity",
  version: 1,
  schema: EngagementConfig,
  defaults: { name: "Engaged" },
  fields: [{ key: "name", label: "Engagement name", kind: "text", placeholder: "Opened the map" }],
  ports: () => OUT,
  execute: (ctx: ExecContext<z.infer<typeof EngagementConfig>>) => ({
    kind: "next",
    port: "out",
    effects: [{ kind: "track_engagement", nodeId: ctx.nodeId, name: ctx.config.name }],
  }),
});

/** An https link without user name or password, for a participant to open. */
const linkUrl = z
  .string()
  .trim()
  .max(500)
  .refine(
    (u) => {
      try {
        const url = new URL(u);
        return url.protocol === "https:" && !url.username && !url.password && !!url.hostname;
      } catch {
        return false;
      }
    },
    { message: "Use a full https:// address." },
  );

const RedirectConfig = z.object({
  url: linkUrl,
  label: z.string().trim().min(1).max(40),
});

const redirect = live({
  type: "end.redirect",
  category: "end",
  title: "Redirect",
  description:
    "Completes the journey and shows the participant a button to a web page, such as your shop or a feedback form.",
  icon: "ExternalLink",
  version: 1,
  terminal: true,
  schema: RedirectConfig,
  defaults: { url: "", label: "Continue" },
  fields: [
    { key: "url", label: "Page", kind: "text", placeholder: "https://example.com/thanks" },
    { key: "label", label: "Button text", kind: "text", placeholder: "Continue" },
  ],
  ports: () => [],
  execute: () => ({ kind: "end", status: "completed", detail: { redirect: true } }),
});

export const AI_CONTENT_CHANNELS = ["sms", "email", "push"] as const;
/** Length limits per channel, as the matching message steps. */
export const AI_CONTENT_LIMITS = {
  sms: { subject: 0, body: 300 },
  email: { subject: 120, body: 2000 },
  push: { subject: 60, body: 200 },
} as const;

const AiContentConfig = z
  .object({
    channel: z.enum(AI_CONTENT_CHANNELS),
    brief: z.string().trim().max(300),
    subject: z.string().trim().max(120),
    body: z.string().trim().max(2000),
    approved: z.boolean(),
  })
  .superRefine((c, ctx) => {
    const limits = AI_CONTENT_LIMITS[c.channel];
    if (c.subject.length > limits.subject && limits.subject > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["subject"],
        message: `Keep it to ${limits.subject} characters.`,
      });
    }
    if (c.body.length > limits.body) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: `Keep it to ${limits.body} characters.`,
      });
    }
    for (const key of ["subject", "body"] as const) {
      if (unknownPlaceholders(c[key]).length) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Only ${PLACEHOLDER_LIST} can be used.`,
        });
      }
    }
  });
type AiContentConfig = z.infer<typeof AiContentConfig>;

function aiContentMessage(c: AiContentConfig): OutgoingMessage {
  if (c.channel === "email") return { channel: "email", subject: c.subject, body: c.body };
  if (c.channel === "push") return { channel: "push", title: c.subject, body: c.body };
  return { channel: "sms", body: c.body };
}

const aiContent = live({
  type: "ai.content",
  category: "ai",
  title: "AI content",
  description:
    "AI drafts a message from your brief; you edit and approve it before publishing. Customers get exactly the approved text.",
  icon: "PenLine",
  version: 1,
  schema: AiContentConfig,
  defaults: { channel: "sms", brief: "", subject: "", body: "", approved: false },
  fields: [{ key: "body", label: "Message", kind: "ai_content" }],
  ports: () => OUT,
  check: (c) => {
    const issues: { level: "error" | "warning"; message: string }[] = [];
    if (!c.body) issues.push({ level: "error", message: "Write the message or draft it with AI." });
    if (c.channel !== "sms" && !c.subject) {
      issues.push({
        level: "error",
        message: c.channel === "email" ? "Add a subject." : "Add a title.",
      });
    }
    if (c.body && !c.approved) {
      issues.push({
        level: "error",
        message: "Review the message and approve it before publishing.",
      });
    }
    return issues;
  },
  execute: (ctx: ExecContext<AiContentConfig>): NodeResult => {
    const c = ctx.config;
    if (!c.approved || !c.body || (c.channel !== "sms" && !c.subject)) {
      return { kind: "next", port: "out", detail: { skipped: "not_approved" } };
    }
    return {
      kind: "next",
      port: "out",
      detail: { channel: c.channel },
      effects: [{ kind: "send_message", nodeId: ctx.nodeId, message: aiContentMessage(c) }],
    };
  },
});

/* ------------------------------------------------------------------ phase 11: forms & questions */

const ANSWER_PORTS: PortDefinition[] = [
  { id: "answered", label: "Answered" },
  { id: "no_answer", label: "No answer" },
];

const WAIT_FIELD = {
  key: "timeoutHours",
  label: "Wait for an answer (hours)",
  kind: "number",
  min: 1,
  max: 2160,
  help: "Then the journey takes 'No answer'.",
} as const;

const TEXT_FIELDS = [
  { key: "title", label: "Title", kind: "text", placeholder: "Tell us about you" },
  { key: "intro", label: "Intro (optional)", kind: "text", multiline: true },
  { key: "submitLabel", label: "Button text", kind: "text", placeholder: "Send" },
] as const;

/**
 * A step that shows the participant a form and waits for their answer. The API checks the
 * answer (`checkResponse`) and the database emits `flow.form_answered` with the port to take.
 * `known`: the step can be skipped because the facts already have what it asks.
 */
function waitForAnswer<C extends { timeoutHours: number }>(
  ports: (c: C) => PortDefinition[],
  known?: (c: C, facts: ParticipantFacts) => boolean,
  eventType: string = FORM_ANSWERED_EVENT,
) {
  return (ctx: ExecContext<C>): NodeResult => {
    if (ctx.input.kind === "timer") {
      return { kind: "next", port: "no_answer", detail: { reason: "timed_out" } };
    }
    if (ctx.input.kind === "event") {
      const m = ctx.input.event.metadata;
      const port = typeof m.port === "string" ? m.port : "";
      const allowed = ports(ctx.config).some((p) => p.id === port && p.id !== "no_answer");
      if (m.nodeId !== ctx.nodeId || !allowed) {
        return { kind: "wait", wait: ctx.wait!, detail: { ignored: ctx.input.event.id } };
      }
      return {
        kind: "next",
        port,
        detail: typeof m.score === "number" ? { score: m.score, total: m.total } : undefined,
      };
    }
    if (known?.(ctx.config, ctx.facts)) {
      return { kind: "next", port: "answered", detail: { skipped: "known" } };
    }
    return {
      kind: "wait",
      wait: {
        kind: "event",
        eventTypes: [eventType],
        timeoutAt: new Date(ctx.now.getTime() + hours(ctx.config.timeoutHours)).toISOString(),
      },
    };
  };
}

const LinkClickConfig = z.object({ url: z.union([z.literal(""), linkUrl]) });

const linkClick = live({
  type: "trigger.link_click",
  category: "trigger",
  title: "Link click",
  description:
    "Starts when someone who joined opens the campaign's tracked link, then sends them on to your page.",
  icon: "Link",
  version: 1,
  trigger: { eventTypes: [LINK_CLICKED_EVENT] },
  schema: LinkClickConfig,
  defaults: { url: "" },
  fields: [
    {
      key: "url",
      label: "Send them to (optional)",
      kind: "text",
      placeholder: "https://example.com/offer",
      help: "Leave empty to show the campaign page.",
    },
  ],
  ports: () => OUT,
  execute: () => ({ kind: "next", port: "out" }),
});

const FormSubmissionConfig = z.object({
  title: formText.title,
  intro: formText.intro,
  submitLabel: formText.submitLabel,
  questions: questionList(),
});

const formSubmission = live({
  type: "trigger.form_submission",
  category: "trigger",
  title: "Form submitted",
  description:
    "Shows a form on the campaign page to people who joined; their answers start the journey.",
  icon: "FileInput",
  version: 1,
  trigger: { eventTypes: [FORM_SUBMITTED_EVENT] },
  schema: FormSubmissionConfig,
  defaults: {
    title: "Tell us about you",
    intro: "",
    submitLabel: "Start",
    questions: [
      {
        id: "q1",
        label: "What brings you here?",
        kind: "text",
        options: [],
        required: false,
        saveAs: "",
      },
    ],
  },
  fields: [
    ...TEXT_FIELDS,
    { key: "questions", label: "Questions", kind: "questions", variant: "form" },
  ],
  ports: () => OUT,
  execute: () => ({ kind: "next", port: "out" }),
});

const RegistrationConfig = z.object({
  title: formText.title,
  intro: formText.intro,
  submitLabel: formText.submitLabel,
  phone: z.enum(["off", "optional", "required"]),
  skipIfKnown: z.boolean(),
  timeoutHours: answerWait,
});
type RegistrationConfig = z.infer<typeof RegistrationConfig>;

const registrationForm = live({
  type: "customer.registration_form",
  category: "customer",
  title: "Registration form",
  description: "Asks for the participant's name and, if you choose, their mobile number.",
  icon: "ClipboardList",
  version: 1,
  schema: RegistrationConfig,
  defaults: {
    title: "Complete your registration",
    intro: "",
    submitLabel: "Save",
    phone: "optional",
    skipIfKnown: true,
    timeoutHours: 168,
  },
  fields: [
    ...TEXT_FIELDS,
    {
      key: "phone",
      label: "Mobile number",
      kind: "select",
      options: [
        { value: "off", label: "Don't ask" },
        { value: "optional", label: "Optional" },
        { value: "required", label: "Required" },
      ],
    },
    {
      key: "skipIfKnown",
      label: "Skip when we already have these details",
      kind: "boolean",
    },
    WAIT_FIELD,
  ],
  ports: () => ANSWER_PORTS,
  listensTo: [FORM_ANSWERED_EVENT],
  execute: waitForAnswer<RegistrationConfig>(
    () => ANSWER_PORTS,
    (c, f) => c.skipIfKnown && !!f.contact?.name && (c.phone !== "required" || !!f.contact.phone),
  ),
});

const PhoneConfig = z.object({
  title: formText.title,
  intro: formText.intro,
  submitLabel: formText.submitLabel,
  skipIfKnown: z.boolean(),
  timeoutHours: answerWait,
});
type PhoneConfig = z.infer<typeof PhoneConfig>;

const phoneNumber = live({
  type: "customer.phone",
  category: "customer",
  title: "Phone number",
  description:
    "Asks for a mobile number (with country code). Messages still need the matching consent.",
  icon: "Phone",
  version: 1,
  schema: PhoneConfig,
  defaults: {
    title: "Add your mobile number",
    intro: "We'll text you when your next reward is ready.",
    submitLabel: "Save",
    skipIfKnown: true,
    timeoutHours: 168,
  },
  fields: [
    ...TEXT_FIELDS,
    { key: "skipIfKnown", label: "Skip when we already have a number", kind: "boolean" },
    WAIT_FIELD,
  ],
  ports: () => ANSWER_PORTS,
  listensTo: [FORM_ANSWERED_EVENT],
  execute: waitForAnswer<PhoneConfig>(
    () => ANSWER_PORTS,
    (c, f) => c.skipIfKnown && !!f.contact?.phone,
  ),
});

const CustomFormConfig = z.object({
  title: formText.title,
  intro: formText.intro,
  submitLabel: formText.submitLabel,
  questions: questionList(),
  timeoutHours: answerWait,
});
type CustomFormConfig = z.infer<typeof CustomFormConfig>;

const customForm = live({
  type: "customer.custom_form",
  category: "customer",
  title: "Custom form",
  description:
    "Your own questions. Answers can also be saved as profile fields for If / Else rules.",
  icon: "FormInput",
  version: 1,
  schema: CustomFormConfig,
  defaults: {
    title: "A few questions",
    intro: "",
    submitLabel: "Send",
    questions: [
      {
        id: "q1",
        label: "Which shop do you visit most?",
        kind: "text",
        options: [],
        required: true,
        saveAs: "",
      },
    ],
    timeoutHours: 168,
  },
  fields: [
    ...TEXT_FIELDS,
    { key: "questions", label: "Questions", kind: "questions", variant: "form" },
    WAIT_FIELD,
  ],
  ports: () => ANSWER_PORTS,
  listensTo: [FORM_ANSWERED_EVENT],
  execute: waitForAnswer<CustomFormConfig>(() => ANSWER_PORTS),
});

const ProfileConfig = z
  .object({
    title: formText.title,
    intro: formText.intro,
    submitLabel: formText.submitLabel,
    questions: questionList(5),
    skipIfKnown: z.boolean(),
    timeoutHours: answerWait,
  })
  .superRefine((c, ctx) => {
    c.questions.forEach((q, i) => {
      if (!q.saveAs) {
        ctx.addIssue({
          code: "custom",
          path: ["questions", i, "saveAs"],
          message: "Name the profile field each answer goes to.",
        });
      }
      if (!PROFILE_KINDS.includes(q.kind)) {
        ctx.addIssue({
          code: "custom",
          path: ["questions", i, "kind"],
          message: "Profile fields hold one value: use text, number, one choice, yes / no or date.",
        });
      }
    });
  });
type ProfileConfig = z.infer<typeof ProfileConfig>;

const customerProfile = live({
  type: "customer.profile",
  category: "customer",
  title: "Customer profile",
  description:
    "Asks the participant for profile fields, such as favourite category, and saves the answers.",
  icon: "IdCard",
  version: 1,
  schema: ProfileConfig,
  defaults: {
    title: "Personalise your offers",
    intro: "",
    submitLabel: "Save",
    questions: [
      {
        id: "q1",
        label: "What do you shop for most?",
        kind: "choice",
        options: ["Food", "Fashion", "Electronics"],
        required: true,
        saveAs: "favourite_category",
      },
    ],
    skipIfKnown: true,
    timeoutHours: 168,
  },
  fields: [
    ...TEXT_FIELDS,
    { key: "questions", label: "Profile questions", kind: "questions", variant: "profile" },
    { key: "skipIfKnown", label: "Skip when every field already has a value", kind: "boolean" },
    WAIT_FIELD,
  ],
  ports: () => ANSWER_PORTS,
  listensTo: [FORM_ANSWERED_EVENT],
  execute: waitForAnswer<ProfileConfig>(
    () => ANSWER_PORTS,
    (c, f) => c.skipIfKnown && c.questions.every((q) => !!f.attributes?.[q.saveAs]),
  ),
});

const QuizConfig = z
  .object({
    title: formText.title,
    intro: formText.intro,
    submitLabel: formText.submitLabel,
    questions: z
      .array(QuizQuestion)
      .min(1, "Add at least one question.")
      .max(MAX_QUESTIONS)
      .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, {
        message: "Each question needs its own id.",
      }),
    passCount: z.number().int().min(1).max(MAX_QUESTIONS),
    showScore: z.boolean(),
    timeoutHours: answerWait,
  })
  .refine((c) => c.passCount <= c.questions.length, {
    message: "The pass mark can't be more than the number of questions.",
    path: ["passCount"],
  });
type QuizConfig = z.infer<typeof QuizConfig>;

const QUIZ_PORTS: PortDefinition[] = [
  { id: "passed", label: "Passed" },
  { id: "failed", label: "Failed" },
  { id: "no_answer", label: "No answer" },
];

const quiz = live({
  type: "engagement.quiz",
  category: "engagement",
  title: "Quiz",
  description:
    "Multiple-choice questions, scored on the server. 'Passed' when enough answers are right.",
  icon: "CircleHelp",
  version: 1,
  schema: QuizConfig,
  defaults: {
    title: "Fest quiz",
    intro: "Answer correctly to unlock your reward.",
    submitLabel: "Check my answers",
    questions: [
      {
        id: "q1",
        label: "How many shops take part this year?",
        options: ["10", "25", "40"],
        correct: 1,
      },
    ],
    passCount: 1,
    showScore: true,
    timeoutHours: 168,
  },
  fields: [
    ...TEXT_FIELDS,
    { key: "questions", label: "Questions", kind: "questions", variant: "quiz" },
    {
      key: "passCount",
      label: "Right answers to pass",
      kind: "number",
      min: 1,
      max: MAX_QUESTIONS,
    },
    {
      key: "showScore",
      label: "Show the participant their score",
      kind: "boolean",
      help: "The right answers are never shown.",
    },
    WAIT_FIELD,
  ],
  ports: () => QUIZ_PORTS,
  listensTo: [FORM_ANSWERED_EVENT],
  execute: waitForAnswer<QuizConfig>(() => QUIZ_PORTS),
});

const PollConfig = z
  .object({
    title: formText.title,
    intro: formText.intro,
    submitLabel: formText.submitLabel,
    question: z.string().trim().min(1, "Write the question.").max(150),
    options: z.array(z.string().trim().min(1).max(60)).min(2, "Add at least two options.").max(6),
    saveAs: z.union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(ATTRIBUTE_KEY, "Field names use a-z, 0-9 and '_', starting with a letter."),
    ]),
    branchByAnswer: z.boolean(),
    timeoutHours: answerWait,
  })
  .refine((c) => new Set(c.options.map((o) => o.toLowerCase())).size === c.options.length, {
    message: "Options must be different.",
    path: ["options"],
  });
type PollConfig = z.infer<typeof PollConfig>;

const pollPorts = (c: PollConfig): PortDefinition[] =>
  c.branchByAnswer
    ? [
        ...c.options.map((o, i) => ({
          id: `o${i + 1}`,
          label: o.slice(0, 24) || `Option ${i + 1}`,
        })),
        { id: "no_answer", label: "No answer" },
      ]
    : ANSWER_PORTS;

const poll = live({
  type: "engagement.poll",
  category: "engagement",
  title: "Poll",
  description:
    "One question with 2-6 options. Results are counted per option; the journey can split on the answer.",
  icon: "Vote",
  version: 1,
  schema: PollConfig,
  defaults: {
    title: "Quick poll",
    intro: "",
    submitLabel: "Vote",
    question: "Which event should we run next?",
    options: ["Food walk", "Music night"],
    saveAs: "",
    branchByAnswer: false,
    timeoutHours: 168,
  },
  fields: [
    ...TEXT_FIELDS,
    { key: "question", label: "Question", kind: "text" },
    { key: "options", label: "Options", kind: "options", max: 6 },
    {
      key: "branchByAnswer",
      label: "One path per answer",
      kind: "boolean",
      help: "Off: everyone who votes takes 'Answered'.",
    },
    {
      key: "saveAs",
      label: "Save the answer as profile field (optional)",
      kind: "text",
      placeholder: "favourite_event",
    },
    WAIT_FIELD,
  ],
  ports: pollPorts,
  listensTo: [FORM_ANSWERED_EVENT],
  execute: waitForAnswer<PollConfig>(pollPorts),
});

const SurveyConfig = z.object({
  title: formText.title,
  intro: formText.intro,
  submitLabel: formText.submitLabel,
  questions: questionList(),
  timeoutHours: answerWait,
});
type SurveyConfig = z.infer<typeof SurveyConfig>;

const survey = live({
  type: "engagement.survey",
  category: "engagement",
  title: "Survey",
  description:
    "Several questions, such as ratings and comments. Results show counts and average ratings.",
  icon: "ListChecks",
  version: 1,
  schema: SurveyConfig,
  defaults: {
    title: "How was the fest?",
    intro: "",
    submitLabel: "Send",
    questions: [
      {
        id: "q1",
        label: "How would you rate the fest?",
        kind: "rating",
        options: [],
        required: true,
        saveAs: "",
      },
      {
        id: "q2",
        label: "What could we do better?",
        kind: "text",
        options: [],
        required: false,
        saveAs: "",
      },
    ],
    timeoutHours: 168,
  },
  fields: [
    ...TEXT_FIELDS,
    { key: "questions", label: "Questions", kind: "questions", variant: "survey" },
    WAIT_FIELD,
  ],
  ports: () => ANSWER_PORTS,
  listensTo: [FORM_ANSWERED_EVENT],
  execute: waitForAnswer<SurveyConfig>(() => ANSWER_PORTS),
});

/* ------------------------------------------------------------------ phase 12: games & location */

const PLAY_WAIT_FIELD = {
  key: "timeoutHours",
  label: "Wait for them to play (hours)",
  kind: "number",
  min: 1,
  max: 2160,
  help: "Then the journey takes 'Didn't play'.",
} as const;

const GameConfigSchema = z.object({
  title: gameText.title,
  intro: gameText.intro,
  prizes: prizeList,
  loseLabel: gameText.loseLabel,
  timeoutHours: answerWait,
});

const gamePorts = (c: GameConfig): PortDefinition[] => [
  ...(Array.isArray(c.prizes) ? c.prizes : []).map((p, i) => ({
    id: p.id,
    label: `Won: ${p.label.slice(0, 24) || `Prize ${i + 1}`}`,
  })),
  { id: "lost", label: "No prize" },
  { id: "no_answer", label: "Didn't play" },
];

const GAME_FIELDS = [
  { key: "title", label: "Title", kind: "text" },
  { key: "intro", label: "Intro (optional)", kind: "text", multiline: true },
  {
    key: "prizes",
    label: "Prizes",
    kind: "prizes",
    help: "Each prize has its own path: connect it to a reward step. Chances and stock are never shown to participants.",
  },
  { key: "loseLabel", label: "Shown when there's no prize", kind: "text" },
  PLAY_WAIT_FIELD,
] as const;

const gameDefaults = (title: string): GameConfig => ({
  title,
  intro: "",
  prizes: [
    { id: "pa1", label: "Free coffee", chance: 20, stock: 100 },
    { id: "pb2", label: "10% off", chance: 30, stock: 0 },
  ],
  loseLabel: "Better luck next time",
  timeoutHours: 168,
});

const spinWin = live({
  type: "engagement.spin_win",
  category: "engagement",
  title: "Spin & win",
  description:
    "A prize wheel with chances and stock limits. The draw happens on the server; each prize leads down its own path.",
  icon: "Disc3",
  version: 1,
  schema: GameConfigSchema,
  defaults: gameDefaults("Spin the wheel"),
  fields: [...GAME_FIELDS],
  ports: gamePorts,
  listensTo: [GAME_PLAYED_EVENT],
  execute: waitForAnswer<GameConfig>(gamePorts, undefined, GAME_PLAYED_EVENT),
});

const scratchCard = live({
  type: "engagement.scratch_card",
  category: "engagement",
  title: "Scratch card",
  description:
    "A digital scratch card with chances and stock limits. The result is drawn on the server before the card is scratched.",
  icon: "Ticket",
  version: 1,
  schema: GameConfigSchema,
  defaults: gameDefaults("Scratch to win"),
  fields: [...GAME_FIELDS],
  ports: gamePorts,
  listensTo: [GAME_PLAYED_EVENT],
  execute: waitForAnswer<GameConfig>(gamePorts, undefined, GAME_PLAYED_EVENT),
});

const TreasureHuntConfig = z.object({
  title: gameText.title,
  clues: clueList,
  inOrder: z.boolean(),
  timeoutHours: z.number().int().min(0).max(2160),
});
type TreasureHuntConfig = z.infer<typeof TreasureHuntConfig>;

const treasureHunt = live({
  type: "engagement.treasure_hunt",
  category: "engagement",
  title: "Treasure hunt",
  description:
    "Clues that lead to the campaign's checkpoints. Each verified visit at the right checkpoint solves a clue.",
  icon: "Map",
  version: 1,
  schema: TreasureHuntConfig,
  defaults: {
    title: "Treasure hunt",
    clues: [{ id: "ca1", checkpointId: "", clue: "Where the coffee is always fresh." }],
    inOrder: true,
    timeoutHours: 0,
  },
  fields: [
    { key: "title", label: "Title", kind: "text" },
    {
      key: "clues",
      label: "Clues",
      kind: "clues",
      help: "Each clue points to one checkpoint; a verified visit there solves it.",
    },
    {
      key: "inOrder",
      label: "Solve in order",
      kind: "boolean",
      help: "On: participants see one clue at a time. Off: all clues at once.",
    },
    {
      key: "timeoutHours",
      label: "Give up after (hours)",
      kind: "number",
      min: 0,
      max: 2160,
      help: "0 waits for as long as the campaign runs. Otherwise a 'Timed out' path appears.",
    },
  ],
  ports: (c) =>
    c.timeoutHours > 0
      ? [
          { id: "done", label: "Solved" },
          { id: "timeout", label: "Timed out" },
        ]
      : [{ id: "done", label: "Solved" }],
  listensTo: ["visit.verified"],
  execute: (ctx: ExecContext<TreasureHuntConfig>): NodeResult => {
    const c = ctx.config;
    const found = Array.isArray(ctx.memory.found) ? (ctx.memory.found as string[]) : [];
    const total = c.clues.length;
    if (ctx.input.kind === "enter") {
      return {
        kind: "wait",
        wait: {
          kind: "event",
          eventTypes: ["visit.verified"],
          ...(c.timeoutHours > 0
            ? { timeoutAt: new Date(ctx.now.getTime() + hours(c.timeoutHours)).toISOString() }
            : {}),
        },
        memory: { found: [] },
        detail: { clues: total },
      };
    }
    if (ctx.input.kind === "timer") {
      return { kind: "next", port: "timeout", detail: { found: found.length, clues: total } };
    }
    const cp = ctx.input.event.metadata.checkpointId;
    const open = c.clues.filter((q) => !found.includes(q.id));
    const target = c.inOrder ? open.slice(0, 1) : open;
    const hit = target.find((q) => q.checkpointId === cp);
    if (!hit) {
      return {
        kind: "wait",
        wait: ctx.wait!,
        memory: { found },
        detail: { ignored: ctx.input.event.id },
      };
    }
    const next = [...found, hit.id];
    if (next.length >= total) {
      return { kind: "next", port: "done", detail: { found: next.length, clues: total } };
    }
    return {
      kind: "wait",
      wait: ctx.wait!,
      memory: { found: next },
      detail: { found: next.length, clues: total, solved: hit.id },
    };
  },
});

const ChallengeConfig = z
  .object({
    title: gameText.title,
    description: z.string().trim().max(300),
    measure: z.enum(CHALLENGE_MEASURES),
    target: z.number().int().min(1).max(1_000_000),
    currency: z.union([z.literal(""), z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter code.")]),
    hours: z.number().int().min(1).max(2160),
  })
  .refine((c) => c.measure !== "spend" || c.currency !== "", {
    message: "Choose the currency to count.",
    path: ["currency"],
  })
  .refine((c) => c.measure === "spend" || c.target <= 1000, {
    message: "At most 1000.",
    path: ["target"],
  });
type ChallengeConfig = z.infer<typeof ChallengeConfig>;

/** Event ids a challenge remembers (enough for any target it accepts). */
const CHALLENGE_MEMORY = 1000;

export function challengeUnit(c: { measure: string; target: number; currency?: string }): string {
  if (c.measure === "spend") return c.currency ?? "";
  const u = CHALLENGE_UNITS[c.measure as keyof typeof CHALLENGE_UNITS] ?? ["", ""];
  return c.target === 1 ? u[0] : u[1];
}

const challenge = live({
  type: "engagement.challenge",
  category: "engagement",
  title: "Challenge",
  description:
    "A task with a deadline: visits, different places, purchases or spend. Participants see their progress.",
  icon: "Medal",
  version: 1,
  schema: ChallengeConfig,
  defaults: {
    title: "Visit 3 shops this weekend",
    description: "",
    measure: "visits",
    target: 3,
    currency: "",
    hours: 72,
  },
  fields: [
    { key: "title", label: "Title", kind: "text" },
    { key: "description", label: "Description (optional)", kind: "text", multiline: true },
    {
      key: "measure",
      label: "Count",
      kind: "select",
      options: [
        { value: "visits", label: "Verified visits" },
        { value: "checkpoints", label: "Different checkpoints" },
        { value: "purchases", label: "Purchases" },
        { value: "spend", label: "Amount spent" },
      ],
    },
    { key: "target", label: "Target", kind: "number", min: 1, max: 1_000_000 },
    {
      key: "currency",
      label: "Currency (amount spent only)",
      kind: "text",
      placeholder: "INR",
    },
    { key: "hours", label: "Time to finish (hours)", kind: "number", min: 1, max: 2160 },
  ],
  ports: () => [
    { id: "completed", label: "Completed" },
    { id: "expired", label: "Ran out of time" },
  ],
  listensTo: ["visit.verified", "purchase.recorded"],
  execute: (ctx: ExecContext<ChallengeConfig>): NodeResult => {
    const c = ctx.config;
    const seen = Array.isArray(ctx.memory.seen) ? (ctx.memory.seen as string[]) : [];
    const done = Number(ctx.memory.done) || 0;
    if (ctx.input.kind === "enter") {
      return {
        kind: "wait",
        wait: {
          kind: "event",
          eventTypes: [
            c.measure === "purchases" || c.measure === "spend"
              ? "purchase.recorded"
              : "visit.verified",
          ],
          timeoutAt: new Date(ctx.now.getTime() + hours(c.hours)).toISOString(),
        },
        memory: { seen: [], done: 0 },
        detail: { target: c.target },
      };
    }
    if (ctx.input.kind === "timer") {
      return { kind: "next", port: "expired", detail: { done, target: c.target } };
    }
    const e = ctx.input.event;
    const ignore = (): NodeResult => ({
      kind: "wait",
      wait: ctx.wait!,
      memory: { seen, done },
      detail: { ignored: e.id },
    });
    let key: string | null = null;
    let add = 0;
    if (c.measure === "visits" && e.type === "visit.verified") {
      key = e.id;
      add = 1;
    } else if (c.measure === "checkpoints" && e.type === "visit.verified") {
      key = typeof e.metadata.checkpointId === "string" ? e.metadata.checkpointId : null;
      add = 1;
    } else if (c.measure === "purchases" && e.type === "purchase.recorded") {
      key = e.id;
      add = 1;
    } else if (c.measure === "spend" && e.type === "purchase.recorded") {
      const amount = Number(e.metadata.amount);
      if (String(e.metadata.currency ?? "").toUpperCase() !== c.currency) return ignore();
      if (!Number.isFinite(amount) || amount <= 0) return ignore();
      key = e.id;
      add = amount;
    }
    if (!key || seen.includes(key)) return ignore();
    const total = Math.round((done + add) * 100) / 100;
    if (total >= c.target) {
      return { kind: "next", port: "completed", detail: { done: total, target: c.target } };
    }
    return {
      kind: "wait",
      wait: ctx.wait!,
      memory: { seen: [...seen, key].slice(-CHALLENGE_MEMORY), done: total },
      detail: { done: total, target: c.target },
    };
  },
});

const LocationConfig = z.object({
  title: gameText.title,
  intro: gameText.intro,
  checkpointIds: z.array(uuid).max(20),
  radiusMeters: z.number().int().min(50).max(5000),
  untilNear: z.boolean(),
  timeoutHours: answerWait,
});
type LocationConfig = z.infer<typeof LocationConfig>;

const locationPorts = (c: LocationConfig): PortDefinition[] => [
  { id: "near", label: "Nearby" },
  ...(c.untilNear ? [] : [{ id: "far", label: "Not nearby" }]),
  { id: "no_answer", label: "Didn't share" },
];

const locationCheck = live({
  type: "condition.location",
  category: "condition",
  title: "Location check",
  description:
    "Asks the participant to share their location once and checks they're near a checkpoint. Only the result is stored, never the position.",
  icon: "MapPin",
  version: 1,
  schema: LocationConfig,
  defaults: {
    title: "Check you're at the fest",
    intro: "Share your location once so we can unlock your next step. We don't keep it.",
    checkpointIds: [],
    radiusMeters: 200,
    untilNear: true,
    timeoutHours: 72,
  },
  fields: [
    { key: "title", label: "Title", kind: "text" },
    { key: "intro", label: "Intro (optional)", kind: "text", multiline: true },
    {
      key: "checkpointIds",
      label: "Near these checkpoints",
      kind: "checkpoints",
      help: "Leave empty to accept any checkpoint in the campaign. Their places need a map position.",
    },
    { key: "radiusMeters", label: "Within (metres)", kind: "number", min: 50, max: 5000 },
    {
      key: "untilNear",
      label: "Let them try again until they're nearby",
      kind: "boolean",
      help: "Off: a check from too far away takes 'Not nearby'. Phone locations can be faked, so don't guard valuable prizes with this alone.",
    },
    {
      key: "timeoutHours",
      label: "Wait for them to share (hours)",
      kind: "number",
      min: 1,
      max: 2160,
      help: "Then the journey takes 'Didn't share'.",
    },
  ],
  ports: locationPorts,
  listensTo: [LOCATION_CHECKED_EVENT],
  execute: waitForAnswer<LocationConfig>(locationPorts, undefined, LOCATION_CHECKED_EVENT),
});

/* ------------------------------------------------------------------ phase 13: OTP, contests, referrals */

const OTP_PORTS: PortDefinition[] = [
  { id: "verified", label: "Verified" },
  { id: "failed", label: "Wrong code" },
  { id: "no_answer", label: "Didn't verify" },
];

const WhatsappOtpConfig = z.object({
  title: communityText.title,
  intro: communityText.intro,
  template: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,64}$/, "Use the approved template's name (lowercase, digits, _)."),
  language: z.enum(whatsappLanguages),
  expiryMinutes: z.number().int().min(5).max(30),
  maxAttempts: z.number().int().min(3).max(10),
  timeoutHours: answerWait,
});
type WhatsappOtpConfig = z.infer<typeof WhatsappOtpConfig>;

const whatsappOtp = live({
  type: "customer.whatsapp_otp",
  category: "customer",
  title: "WhatsApp OTP",
  description:
    "Verifies the participant's mobile number with a one-time code sent on WhatsApp. Needs a WhatsApp provider before it can be published.",
  icon: "MessageSquareLock",
  version: 1,
  schema: WhatsappOtpConfig,
  defaults: {
    title: "Verify your WhatsApp number",
    intro: "We'll send a 6-digit code to your WhatsApp.",
    template: "verification_code",
    language: "en",
    expiryMinutes: 10,
    maxAttempts: 5,
    timeoutHours: 72,
  },
  fields: [
    { key: "title", label: "Title", kind: "text" },
    { key: "intro", label: "Intro (optional)", kind: "text", multiline: true },
    {
      key: "template",
      label: "Authentication template name",
      kind: "text",
      placeholder: "verification_code",
      help: "An approved WhatsApp authentication template whose only variable, {{1}}, is the code.",
    },
    {
      key: "language",
      label: "Template language",
      kind: "select",
      options: [
        { value: "en", label: "English" },
        { value: "en_US", label: "English (US)" },
        { value: "hi", label: "Hindi" },
        { value: "ml", label: "Malayalam" },
        { value: "ta", label: "Tamil" },
        { value: "kn", label: "Kannada" },
      ],
    },
    {
      key: "expiryMinutes",
      label: "Code works for (minutes)",
      kind: "number",
      min: 5,
      max: 30,
    },
    {
      key: "maxAttempts",
      label: "Wrong codes allowed",
      kind: "number",
      min: 3,
      max: 10,
      help: "After this many wrong codes the journey takes 'Wrong code'.",
    },
    {
      key: "timeoutHours",
      label: "Wait for them to verify (hours)",
      kind: "number",
      min: 1,
      max: 2160,
      help: "Then the journey takes 'Didn't verify'.",
    },
  ],
  ports: () => OTP_PORTS,
  listensTo: [OTP_CHECKED_EVENT],
  execute: waitForAnswer<WhatsappOtpConfig>(() => OTP_PORTS, undefined, OTP_CHECKED_EVENT),
});

const ContestConfig = z.object({
  title: communityText.title,
  prompt: z.string().trim().min(1, "Write what people should send in.").max(300),
  maxLength: z.number().int().min(50).max(2000),
  closesAt: z.union([z.literal(""), z.iso.datetime({ offset: true })]),
  placings: placingList,
  resultsDays: z.number().int().min(1).max(90),
});
type ContestConfig = z.infer<typeof ContestConfig>;

const contest = live({
  type: "engagement.contest",
  category: "engagement",
  title: "Contest",
  description:
    "Participants send a short written entry. You shortlist and place entries in the results, then announce them: each placing has its own path.",
  icon: "Trophy",
  version: 1,
  schema: ContestConfig,
  defaults: {
    title: "Best fest memory",
    prompt: "Tell us your favourite moment from the fest in a few lines.",
    maxLength: 500,
    closesAt: "",
    placings: ["Winner", "Runner-up"],
    resultsDays: 14,
  },
  fields: [
    { key: "title", label: "Title", kind: "text" },
    { key: "prompt", label: "What to send in", kind: "text", multiline: true },
    { key: "maxLength", label: "Longest entry (characters)", kind: "number", min: 50, max: 2000 },
    {
      key: "closesAt",
      label: "Entries close",
      kind: "datetime",
      help: "In your local time. People who reach the step later take 'No entry'.",
    },
    {
      key: "placings",
      label: "Placings",
      kind: "list",
      placeholder: "Winner",
      help: "Up to 5, best first. Each has its own path; entries you don't place take 'Not placed'.",
    },
    {
      key: "resultsDays",
      label: "Announce results within (days)",
      kind: "number",
      min: 1,
      max: 90,
      help: "Counted from the closing time. Without results by then, entrants take 'Not placed'.",
    },
  ],
  ports: contestPorts,
  check: (c) => (c.closesAt ? [] : [{ level: "error", message: "Choose when entries close." }]),
  listensTo: [CONTEST_ENTERED_EVENT, CONTEST_RESULT_EVENT],
  execute: (ctx: ExecContext<ContestConfig>): NodeResult => {
    const c = ctx.config;
    const closes = c.closesAt ? new Date(c.closesAt).getTime() : ctx.now.getTime();
    const entered = ctx.memory.entered === true;
    if (ctx.input.kind === "enter") {
      if (closes <= ctx.now.getTime()) {
        return { kind: "next", port: "no_entry", detail: { reason: "closed" } };
      }
      return {
        kind: "wait",
        wait: {
          kind: "event",
          eventTypes: [CONTEST_ENTERED_EVENT],
          timeoutAt: new Date(closes).toISOString(),
        },
        memory: { entered: false },
      };
    }
    if (ctx.input.kind === "timer") {
      return entered
        ? { kind: "next", port: "not_placed", detail: { reason: "no_results" } }
        : { kind: "next", port: "no_entry", detail: { reason: "closed" } };
    }
    const e = ctx.input.event;
    const ignore: NodeResult = {
      kind: "wait",
      wait: ctx.wait!,
      memory: { entered },
      detail: { ignored: e.id },
    };
    if (e.metadata.nodeId !== ctx.nodeId) return ignore;
    if (e.type === CONTEST_ENTERED_EVENT && !entered) {
      return {
        kind: "wait",
        wait: {
          kind: "event",
          eventTypes: [CONTEST_RESULT_EVENT],
          timeoutAt: new Date(closes + c.resultsDays * 86_400_000).toISOString(),
        },
        memory: { entered: true },
        detail: { entered: true },
      };
    }
    const port = typeof e.metadata.port === "string" ? e.metadata.port : "";
    const allowed = contestPorts(c).some((p) => p.id === port && p.id !== "no_entry");
    if (e.type === CONTEST_RESULT_EVENT && entered && allowed) {
      return { kind: "next", port };
    }
    return ignore;
  },
});

const ReferralConfig = z.object({
  title: communityText.title,
  intro: communityText.intro,
  target: z.number().int().min(1).max(MAX_REFERRAL_TARGET),
  timeoutHours: z.number().int().min(0).max(2160),
});
type ReferralConfig = z.infer<typeof ReferralConfig>;

const referral = live({
  type: "engagement.referral",
  category: "engagement",
  title: "Referral",
  description:
    "Gives each participant an invite link. Friends who join the campaign through it count; the step completes at your target.",
  icon: "Share2",
  version: 1,
  schema: ReferralConfig,
  defaults: {
    title: "Invite 3 friends",
    intro: "Share your link. When 3 friends join, your next reward unlocks.",
    target: 3,
    timeoutHours: 0,
  },
  fields: [
    { key: "title", label: "Title", kind: "text" },
    { key: "intro", label: "Intro (optional)", kind: "text", multiline: true },
    {
      key: "target",
      label: "Friends to invite",
      kind: "number",
      min: 1,
      max: MAX_REFERRAL_TARGET,
      help: "Only friends who join this campaign for the first time count, once each.",
    },
    {
      key: "timeoutHours",
      label: "Give up after (hours)",
      kind: "number",
      min: 0,
      max: 2160,
      help: "0 waits for as long as the campaign runs. Otherwise a 'Timed out' path appears.",
    },
  ],
  ports: (c) =>
    c.timeoutHours > 0
      ? [
          { id: "reached", label: "Target reached" },
          { id: "timeout", label: "Timed out" },
        ]
      : [{ id: "reached", label: "Target reached" }],
  listensTo: [REFERRAL_JOINED_EVENT],
  execute: (ctx: ExecContext<ReferralConfig>): NodeResult => {
    const c = ctx.config;
    const joined = Number(ctx.memory.joined) || 0;
    if (ctx.input.kind === "enter") {
      return {
        kind: "wait",
        wait: {
          kind: "event",
          eventTypes: [REFERRAL_JOINED_EVENT],
          ...(c.timeoutHours > 0
            ? { timeoutAt: new Date(ctx.now.getTime() + hours(c.timeoutHours)).toISOString() }
            : {}),
        },
        memory: { joined: 0 },
        detail: { target: c.target },
      };
    }
    if (ctx.input.kind === "timer") {
      return { kind: "next", port: "timeout", detail: { joined, target: c.target } };
    }
    const m = ctx.input.event.metadata;
    // The database counts friends credited to this step's link (each once).
    const count = Number(m.count);
    if (m.nodeId !== ctx.nodeId || !Number.isInteger(count) || count <= joined) {
      return {
        kind: "wait",
        wait: ctx.wait!,
        memory: { joined },
        detail: { ignored: ctx.input.event.id },
      };
    }
    if (count >= c.target) {
      return { kind: "next", port: "reached", detail: { joined: count, target: c.target } };
    }
    return {
      kind: "wait",
      wait: ctx.wait!,
      memory: { joined: count },
      detail: { joined: count, target: c.target },
    };
  },
});

/* ------------------------------------------------------------------ roadmap */

type Planned = Omit<PlannedNodeDefinition, "availability">;
// Every step in the spec is live since phase 13. New steps can be listed here as "coming soon"
// before they are built.
const planned: Planned[] = [];

export function createDefaultRegistry(): NodeRegistry {
  const registry = new NodeRegistry();
  for (const def of [
    customerRegistered,
    qrScan,
    manualStart,
    scheduled,
    webhookStart,
    purchase,
    shopCheckin,
    ifElse,
    pointsThreshold,
    visitCount,
    dateTime,
    loyaltyPoints,
    delay,
    addTag,
    conversion,
    goal,
    completed,
    failed,
    consentCheck,
    unlockReward,
    thankYou,
    sendEmail,
    sendSms,
    sendWhatsapp,
    segmentCondition,
    abTest,
    sendPush,
    addToSegment,
    changeSegment,
    aiDecision,
    aiPersonalization,
    aiSegmentation,
    aiRecommendation,
    coupon,
    discount,
    gift,
    voucher,
    prizeRedemption,
    uniqueCode,
    waitUntil,
    purchaseStatus,
    trackRevenue,
    webhookRequest,
    updateCustomer,
    campaignCompletion,
    trackEngagement,
    redirect,
    aiContent,
    linkClick,
    formSubmission,
    registrationForm,
    phoneNumber,
    customForm,
    customerProfile,
    quiz,
    poll,
    survey,
    spinWin,
    scratchCard,
    treasureHunt,
    challenge,
    locationCheck,
    whatsappOtp,
    contest,
    referral,
  ]) {
    registry.register(def);
  }
  for (const def of planned) registry.register({ ...def, availability: "planned" });
  return registry;
}

/** The registry every service uses. */
export const defaultRegistry = createDefaultRegistry();
