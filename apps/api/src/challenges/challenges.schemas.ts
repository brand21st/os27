import { z } from "zod";

// Mirrors the dashboard's challenge form (`ChallengeInput` in apps/web/lib/dashboard/contracts.ts).
// The database checks the goal, dates, points and code again.

const day = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-15")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "Use a date like 2027-01-15");

const int = (min: number, max: number, label: string) =>
  z.coerce
    .number({ error: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} can be at most ${max}`);

const Question = z.object({
  id: z.string().trim().max(40).optional(),
  prompt: z.string().trim().max(200, "Keep it under 200 characters"),
  options: z
    .array(z.object({ text: z.string().trim().max(80, "Keep answers under 80 characters") }))
    .min(2)
    .max(5),
  correct: z.coerce.number().int().min(0),
});

export const ChallengeBody = z
  .object({
    name: z.string().trim().min(3, "Use at least 3 characters").max(80),
    description: z.string().trim().max(300, "Keep it under 300 characters").default(""),
    kind: z.enum(["quiz", "visits", "secret_code"]),
    startsAt: z.union([day, z.literal("")]).nullish(),
    endsAt: z.union([day, z.literal("")]).nullish(),
    points: int(0, 10_000, "Points"),
    rewardId: z.union([z.uuid("Choose a reward").toLowerCase(), z.literal("")]).nullish(),
    repeat: z.enum(["once", "daily", "weekly"]).default("once"),
    businessIds: z.array(z.uuid().toLowerCase()).max(200).default([]),
    questions: z.array(Question).max(10, "Up to 10 questions").default([]),
    passMark: int(1, 10, "Pass mark").default(1),
    visits: int(1, 20, "Visits").default(1),
    distinctBusinesses: z.boolean().default(false),
    withinDays: z.union([z.string().trim(), z.number(), z.null()]).optional(),
    code: z.string().trim().max(24, "Keep the code under 24 characters").default(""),
    hint: z.string().trim().max(160, "Keep the hint under 160 characters").default(""),
  })
  .superRefine((c, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (c.startsAt && c.endsAt && c.endsAt < c.startsAt)
      add(["endsAt"], "End date must be after the start");
    if (c.points === 0 && !c.rewardId) add(["points"], "Give points, a reward, or both");
    if (new Set(c.businessIds).size !== c.businessIds.length)
      add(["businessIds"], "A business is listed twice");
    if (c.kind === "quiz") {
      c.questions.forEach((q, i) => {
        if (q.prompt.length < 5) add(["questions", i, "prompt"], "Write the question");
        const seen = new Set<string>();
        q.options.forEach((o, k) => {
          const key = o.text.toLowerCase();
          if (!key) add(["questions", i, "options", k, "text"], "Fill in the answer");
          else if (seen.has(key))
            add(["questions", i, "options", k, "text"], "Same as another answer");
          seen.add(key);
        });
        if (q.correct >= q.options.length)
          add(["questions", i, "correct"], "Choose the right answer");
      });
      if (c.questions.length === 0) add(["questions"], "Add at least one question");
      else if (c.passMark > c.questions.length)
        add(["passMark"], `There are only ${c.questions.length} questions`);
    }
    if (c.kind === "visits") {
      const w = c.withinDays === null || c.withinDays === undefined ? "" : String(c.withinDays);
      if (w && !/^\d+$/.test(w)) add(["withinDays"], "Use a number of days");
      else if (w && (Number(w) < 1 || Number(w) > 365))
        add(["withinDays"], "Between 1 and 365 days");
      if (c.distinctBusinesses && c.businessIds.length > 0 && c.visits > c.businessIds.length)
        add(["visits"], `Only ${c.businessIds.length} businesses are included`);
    }
    if (c.kind === "secret_code") {
      if (c.code.length < 4) add(["code"], "Use at least 4 characters");
      else if (!/^[A-Za-z0-9-]+$/.test(c.code)) add(["code"], "Letters, numbers and dashes only");
      if (c.repeat !== "once") add(["repeat"], "A secret code can only be used once per person");
    }
  })
  .transform((c) => ({
    name: c.name,
    description: c.description,
    kind: c.kind,
    startsAt: c.startsAt || null,
    endsAt: c.endsAt || null,
    points: c.points,
    rewardId: c.rewardId || null,
    repeat: c.repeat,
    businessIds: c.businessIds,
    questions: c.questions,
    passMark: c.passMark,
    visits: c.visits,
    distinctBusinesses: c.distinctBusinesses,
    withinDays:
      c.withinDays === null || c.withinDays === undefined || c.withinDays === ""
        ? null
        : Number(c.withinDays),
    code: c.kind === "secret_code" ? c.code.toUpperCase() : null,
    hint: c.hint,
  }));
export type ChallengeBody = z.infer<typeof ChallengeBody>;

export const QuizAttemptBody = z.object({
  answers: z.array(z.coerce.number().int().min(0).max(4)).min(1).max(10),
});
export type QuizAttemptBody = z.infer<typeof QuizAttemptBody>;

export const CodeAttemptBody = z.object({
  code: z.string().trim().min(1, "Enter the code").max(40),
});
export type CodeAttemptBody = z.infer<typeof CodeAttemptBody>;

export const MyChallengesQuery = z.object({
  businessId: z.uuid().toLowerCase().optional(),
});
export type MyChallengesQuery = z.infer<typeof MyChallengesQuery>;
