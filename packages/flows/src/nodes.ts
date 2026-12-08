import { z } from "zod";
import {
  type LiveNodeDefinition,
  NodeRegistry,
  type PlannedNodeDefinition,
  type PortDefinition,
} from "./registry.js";
import { assignVariant, VARIANT_IDS } from "./experiments.js";
import { MESSAGE_PLACEHOLDERS, unknownPlaceholders } from "./messages.js";
import type { ExecContext, NodeResult, ParticipantFacts } from "./runtime.js";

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
] as const;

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
  description: "Splits the journey on points, visits, shops visited or customer tags.",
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

const PLACEHOLDER_HELP = `You can use ${MESSAGE_PLACEHOLDERS.map((p) => `{{${p}}}`).join(" and ")}.`;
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
      message: `Only ${MESSAGE_PLACEHOLDERS.map((p) => `{{${p}}}`).join(" and ")} can be used.`,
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

/* ------------------------------------------------------------------ roadmap */

type Planned = Omit<PlannedNodeDefinition, "availability">;
const planned: Planned[] = [
  // Triggers
  {
    type: "trigger.qr_scan",
    category: "trigger",
    title: "QR code scan",
    description: "Starts when a campaign QR code is scanned.",
    icon: "QrCode",
    phase: 3,
  },
  {
    type: "trigger.link_click",
    category: "trigger",
    title: "Link click",
    description: "Starts when a tracked link is opened.",
    icon: "Link",
    phase: 3,
  },
  {
    type: "trigger.form_submission",
    category: "trigger",
    title: "Form submitted",
    description: "Starts when a campaign form is submitted.",
    icon: "FileInput",
    phase: 3,
  },
  {
    type: "trigger.manual",
    category: "trigger",
    title: "Manual start",
    description: "Staff add customers to the journey by hand.",
    icon: "Hand",
    phase: 4,
  },
  {
    type: "trigger.scheduled",
    category: "trigger",
    title: "Scheduled",
    description: "Starts for a segment at a set time.",
    icon: "CalendarClock",
    phase: 4,
  },
  {
    type: "trigger.purchase",
    category: "trigger",
    title: "Purchase",
    description: "Starts on a verified purchase.",
    icon: "ShoppingBag",
    phase: 4,
  },
  {
    type: "trigger.webhook",
    category: "trigger",
    title: "Webhook",
    description: "Starts from a signed webhook call.",
    icon: "Webhook",
    phase: 4,
  },
  // Customer data
  {
    type: "customer.registration_form",
    category: "customer",
    title: "Registration form",
    description: "Collects name and contact details.",
    icon: "ClipboardList",
    phase: 3,
  },
  {
    type: "customer.phone",
    category: "customer",
    title: "Phone number",
    description: "Asks for a phone number.",
    icon: "Phone",
    phase: 3,
  },
  {
    type: "customer.whatsapp_otp",
    category: "customer",
    title: "WhatsApp OTP",
    description: "Verifies the phone number with a WhatsApp code.",
    icon: "MessageSquareLock",
    phase: 4,
  },
  {
    type: "customer.custom_form",
    category: "customer",
    title: "Custom form",
    description: "Your own questions.",
    icon: "FormInput",
    phase: 3,
  },
  {
    type: "customer.profile",
    category: "customer",
    title: "Customer profile",
    description: "Updates profile fields.",
    icon: "IdCard",
    phase: 3,
  },
  {
    type: "customer.segment",
    category: "customer",
    title: "Customer segment",
    description: "Adds the customer to a segment.",
    icon: "Users",
    phase: 6,
  },
  // Engagement
  {
    type: "engagement.quiz",
    category: "engagement",
    title: "Quiz",
    description: "A short quiz.",
    icon: "CircleHelp",
    phase: 3,
  },
  {
    type: "engagement.poll",
    category: "engagement",
    title: "Poll",
    description: "A one-question poll.",
    icon: "Vote",
    phase: 3,
  },
  {
    type: "engagement.survey",
    category: "engagement",
    title: "Survey",
    description: "A multi-question survey.",
    icon: "ListChecks",
    phase: 3,
  },
  {
    type: "engagement.contest",
    category: "engagement",
    title: "Contest",
    description: "Entries judged for prizes.",
    icon: "Trophy",
    phase: 3,
  },
  {
    type: "engagement.treasure_hunt",
    category: "engagement",
    title: "Treasure hunt",
    description: "Clues that lead to shops.",
    icon: "Map",
    phase: 3,
  },
  {
    type: "engagement.spin_win",
    category: "engagement",
    title: "Spin & win",
    description: "A prize wheel with odds and stock limits.",
    icon: "Disc3",
    phase: 3,
  },
  {
    type: "engagement.scratch_card",
    category: "engagement",
    title: "Scratch card",
    description: "A digital scratch card.",
    icon: "Ticket",
    phase: 3,
  },
  {
    type: "engagement.challenge",
    category: "engagement",
    title: "Challenge",
    description: "A task to complete.",
    icon: "Medal",
    phase: 3,
  },
  {
    type: "engagement.referral",
    category: "engagement",
    title: "Referral",
    description: "Invite friends to join.",
    icon: "Share2",
    phase: 4,
  },
  // Conditions
  {
    type: "condition.location",
    category: "condition",
    title: "Location check",
    description: "Checks the customer is near a place (with permission).",
    icon: "MapPin",
    phase: 3,
  },
  {
    type: "condition.purchase_status",
    category: "condition",
    title: "Purchase status",
    description: "Splits on whether they bought.",
    icon: "Receipt",
    phase: 4,
  },
  {
    type: "condition.campaign_completion",
    category: "condition",
    title: "Campaign completed",
    description: "Splits on another campaign's completion.",
    icon: "CheckCheck",
    phase: 3,
  },
  // Rewards
  {
    type: "reward.coupon",
    category: "reward",
    title: "Coupon",
    description: "Issues a coupon code.",
    icon: "TicketPercent",
    phase: 3,
  },
  {
    type: "reward.gift",
    category: "reward",
    title: "Gift",
    description: "A gift to collect in store.",
    icon: "Gift",
    phase: 3,
  },
  {
    type: "reward.discount",
    category: "reward",
    title: "Discount",
    description: "A discount on the next purchase.",
    icon: "Percent",
    phase: 3,
  },
  {
    type: "reward.voucher",
    category: "reward",
    title: "Digital voucher",
    description: "A voucher with a unique code.",
    icon: "Wallet",
    phase: 3,
  },
  {
    type: "reward.prize_redemption",
    category: "reward",
    title: "Prize redemption",
    description: "Staff hand over a prize.",
    icon: "PackageCheck",
    phase: 3,
  },
  // Messages
  {
    type: "communication.push",
    category: "communication",
    title: "Push notification",
    description: "Sends a web push notification.",
    icon: "Bell",
    phase: 6,
  },
  // Automation
  {
    type: "automation.schedule",
    category: "automation",
    title: "Wait until",
    description: "Waits until a date and time.",
    icon: "CalendarClock",
    phase: 4,
  },
  {
    type: "automation.webhook_request",
    category: "automation",
    title: "Webhook request",
    description: "Calls your system with a signed request.",
    icon: "Send",
    phase: 4,
  },
  {
    type: "automation.update_customer",
    category: "automation",
    title: "Update customer",
    description: "Changes profile fields.",
    icon: "UserPen",
    phase: 4,
  },
  {
    type: "automation.change_segment",
    category: "automation",
    title: "Change segment",
    description: "Moves the customer to another segment.",
    icon: "Shuffle",
    phase: 6,
  },
  {
    type: "automation.unique_code",
    category: "automation",
    title: "Generate code",
    description: "Creates a unique code for the customer.",
    icon: "Hash",
    phase: 3,
  },
  // AI
  {
    type: "ai.segmentation",
    category: "ai",
    title: "AI segmentation",
    description: "Groups customers by behaviour.",
    icon: "Sparkles",
    phase: 6,
  },
  {
    type: "ai.personalization",
    category: "ai",
    title: "AI personalisation",
    description: "Tailors a message to the customer.",
    icon: "Wand2",
    phase: 6,
  },
  {
    type: "ai.decision",
    category: "ai",
    title: "AI decision",
    description: "Chooses a path from approved options.",
    icon: "BrainCircuit",
    phase: 6,
  },
  {
    type: "ai.content",
    category: "ai",
    title: "AI content",
    description: "Drafts copy for review.",
    icon: "PenLine",
    phase: 2,
  },
  {
    type: "ai.recommendation",
    category: "ai",
    title: "AI recommendation",
    description: "Suggests the next best offer.",
    icon: "Lightbulb",
    phase: 6,
  },
  // Analytics
  {
    type: "analytics.engagement",
    category: "analytics",
    title: "Track engagement",
    description: "Records an engagement event.",
    icon: "Activity",
    phase: 4,
  },
  {
    type: "analytics.revenue",
    category: "analytics",
    title: "Track revenue",
    description: "Records attributed revenue.",
    icon: "IndianRupee",
    phase: 4,
  },
  // Endings
  {
    type: "end.redirect",
    category: "end",
    title: "Redirect",
    description: "Sends the customer to a web page.",
    icon: "ExternalLink",
    phase: 3,
  },
];

export function createDefaultRegistry(): NodeRegistry {
  const registry = new NodeRegistry();
  for (const def of [
    customerRegistered,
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
  ]) {
    registry.register(def);
  }
  for (const def of planned) registry.register({ ...def, availability: "planned" });
  return registry;
}

/** The registry every service uses. */
export const defaultRegistry = createDefaultRegistry();
