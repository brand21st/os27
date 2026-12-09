import { z } from "zod";

// Mirrors `ContestInput`, `ModerationInput` and `ScoreInput` in apps/web/lib/dashboard/contracts.ts.
// The database checks the dates, criteria, judges and prizes again.

const int = (min: number, max: number, label: string) =>
  z.coerce
    .number({ error: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} can be at most ${max}`);

const isoDate = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be a date (YYYY-MM-DD)`)
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), `${label} isn’t a real date`);

export const ContestBody = z
  .object({
    name: z.string().trim().min(3, "Use at least 3 characters").max(80),
    kind: z.enum(["photo", "creative"]),
    description: z.string().trim().max(500, "Keep it under 500 characters").default(""),
    rules: z.string().trim().max(2000, "Keep it under 2,000 characters").default(""),
    entryOpensAt: isoDate("Entries open"),
    entryClosesAt: isoDate("Entries close"),
    judgingEndsAt: isoDate("Judging ends"),
    maxEntriesPerPerson: int(1, 10, "Entries per person"),
    criteria: z
      .array(
        z.object({
          id: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9_-]{1,40}$/, "Unknown criterion")
            .optional()
            .or(z.literal("")),
          name: z.string().trim().min(2, "Name the criterion").max(40),
          description: z.string().trim().max(160).default(""),
          weight: int(5, 100, "Weight"),
        }),
      )
      .min(1, "Add at least one criterion")
      .max(6, "Up to 6 criteria"),
    judgeIds: z
      .array(z.uuid().toLowerCase())
      .min(1, "Choose at least one judge")
      .max(10, "Up to 10 judges"),
    prizes: z
      .array(
        z.object({
          rewardId: z.union([z.uuid().toLowerCase(), z.literal("")]).default(""),
          label: z.string().trim().max(60).default(""),
        }),
      )
      .min(1, "Add at least one prize")
      .max(10, "Up to 10 prizes"),
  })
  .superRefine((c, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (c.entryClosesAt <= c.entryOpensAt)
      add(["entryClosesAt"], "Entries must close after they open");
    if (c.judgingEndsAt < c.entryClosesAt)
      add(["judgingEndsAt"], "Judging can’t end before entries close");
    const sum = c.criteria.reduce((a, x) => a + x.weight, 0);
    if (sum !== 100) add(["criteria"], `Weights add up to ${sum}%. Make them add up to 100%.`);
    const ids = c.criteria.map((k) => k.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) add(["criteria"], "A criterion is listed twice");
    if (new Set(c.judgeIds).size !== c.judgeIds.length)
      add(["judgeIds"], "A judge is listed twice");
    c.prizes.forEach((p, i) => {
      if (!p.rewardId && !p.label)
        add(["prizes", i, "label"], "Link a reward or describe the prize");
    });
  });
export type ContestBody = z.output<typeof ContestBody>;

export const ModerationBody = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().max(200, "Keep it under 200 characters").default(""),
  })
  .superRefine((m, ctx) => {
    if (m.decision === "rejected" && m.reason.length < 5)
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Tell the entrant why, in a few words",
      });
  });
export type ModerationBody = z.output<typeof ModerationBody>;

export const ScoreBody = z.object({
  scores: z.record(z.string(), z.coerce.number().int().min(0).max(10)),
  note: z.string().trim().max(300, "Keep it under 300 characters").default(""),
});
export type ScoreBody = z.output<typeof ScoreBody>;

export const EntryBody = z.object({
  title: z.string().trim().min(3, "Use at least 3 characters").max(80),
  caption: z.string().trim().max(500, "Keep it under 500 characters").default(""),
});
export type EntryBody = z.output<typeof EntryBody>;
