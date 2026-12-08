import { leaderboardDisplays, leaderboardPeriods, leaderboardVisibilities } from "@engage/database";
import { z } from "zod";

// Mirrors the dashboard's leaderboard form (`LeaderboardInput` in
// apps/web/lib/dashboard/contracts.ts). The database checks the same rules again.

const day = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-15")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "Use a date like 2027-01-15");

const rank = z.coerce.number().int().min(1).max(50);

export const LeaderboardBody = z
  .object({
    name: z.string().trim().min(3, "Use at least 3 characters").max(80),
    description: z.string().trim().max(300, "Keep it under 300 characters").default(""),
    /** Only `loyalty` is served; hunts and challenges come with those modules. */
    source: z.enum(["hunt", "challenges", "loyalty"]),
    huntId: z.string().optional(),
    rankBy: z.enum(["points", "checkpoints", "fastest"]).optional(),
    challengeIds: z.array(z.string()).max(50).optional(),
    period: z.enum(leaderboardPeriods),
    startsAt: z.union([day, z.literal("")]).nullish(),
    endsAt: z.union([day, z.literal("")]).nullish(),
    size: z.coerce
      .number()
      .int()
      .refine((n) => [10, 25, 50].includes(n), "Choose 10, 25 or 50"),
    visibility: z.enum(leaderboardVisibilities),
    display: z.enum(leaderboardDisplays),
    prizes: z
      .array(
        z.object({
          fromRank: rank,
          toRank: rank,
          rewardId: z.uuid("Choose a reward").toLowerCase(),
        }),
      )
      .max(5, "Up to 5 prize bands")
      .default([]),
  })
  .transform((b) => {
    const custom = b.period === "custom";
    return {
      ...b,
      startsAt: custom ? b.startsAt || null : null,
      endsAt: custom ? b.endsAt || null : null,
      prizes: [...b.prizes].sort((x, y) => x.fromRank - y.fromRank),
    };
  })
  .superRefine((b, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (b.period === "custom") {
      if (!b.startsAt) add(["startsAt"], "Choose a start date");
      if (!b.endsAt) add(["endsAt"], "Choose an end date");
      if (b.startsAt && b.endsAt && b.endsAt < b.startsAt)
        add(["endsAt"], "End date must be after the start");
    }
    const taken = new Set<number>();
    b.prizes.forEach((p, i) => {
      if (p.toRank < p.fromRank) add(["prizes", i, "toRank"], "Must be at least the from rank");
      else if (p.toRank > b.size) add(["prizes", i, "toRank"], `The board shows ${b.size} places`);
      else
        for (let r = p.fromRank; r <= p.toRank; r++) {
          if (taken.has(r)) {
            add(["prizes", i, "fromRank"], `Rank ${r} already has a prize`);
            break;
          }
          taken.add(r);
        }
    });
  });
export type LeaderboardBody = z.infer<typeof LeaderboardBody>;
