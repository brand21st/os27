import { z } from "zod";

// Mirrors `GameSettingsInput` and `AchievementInput` in apps/web/lib/dashboard/contracts.ts.
// The database checks the ladder, the XP rules and the achievement rules again.

export const XP_SOURCES = [
  "verified_visit",
  "checkpoint",
  "hunt_completed",
  "challenge_completed",
  "contest_entry",
] as const;
export type XpSource = (typeof XP_SOURCES)[number];

const int = (min: number, max: number, label: string) =>
  z.coerce
    .number({ error: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} can be at most ${max}`);

const optionalUuid = z.union([z.uuid().toLowerCase(), z.literal("")]).nullish();

export const GameSettingsBody = z
  .object({
    levels: z
      .array(
        z.object({
          id: optionalUuid,
          name: z.string().trim().min(2, "Name the level").max(30),
          xp: int(0, 1_000_000, "XP"),
          perkId: optionalUuid,
        }),
      )
      .min(2, "Have at least 2 levels")
      .max(10, "Up to 10 levels"),
    xp: z.object({
      verified_visit: int(0, 1000, "XP"),
      checkpoint: int(0, 1000, "XP"),
      hunt_completed: int(0, 1000, "XP"),
      challenge_completed: int(0, 1000, "XP"),
      contest_entry: int(0, 1000, "XP"),
    }),
    dailyCap: z.union([z.string().trim(), z.number(), z.null()]).optional(),
  })
  .superRefine((v, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (v.levels[0] && v.levels[0].xp !== 0)
      add(["levels", 0, "xp"], "The first level starts at 0");
    const names = new Set<string>();
    v.levels.forEach((l, i) => {
      if (i > 0 && l.xp <= v.levels[i - 1]!.xp)
        add(["levels", i, "xp"], "Needs more XP than the level above");
      const k = l.name.toLowerCase();
      if (names.has(k)) add(["levels", i, "name"], "Two levels have this name");
      names.add(k);
    });
    const ids = v.levels.map((l) => l.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) add(["levels"], "A level is listed twice");
    const cap = v.dailyCap === null || v.dailyCap === undefined ? "" : String(v.dailyCap);
    if (cap && !/^\d+$/.test(cap)) add(["dailyCap"], "Use a whole number");
    else if (cap && (Number(cap) < 10 || Number(cap) > 100_000))
      add(["dailyCap"], "Between 10 and 100,000");
    if (Object.values(v.xp).every((x) => x === 0))
      add(["xp"], "At least one activity must earn XP");
  })
  .transform((v) => ({
    levels: v.levels.map((l) => ({
      id: l.id || null,
      name: l.name,
      xp: l.xp,
      perkRewardId: l.perkId || null,
    })),
    xp: v.xp as Record<XpSource, number>,
    dailyCap:
      v.dailyCap === null || v.dailyCap === undefined || v.dailyCap === ""
        ? null
        : Number(v.dailyCap),
  }));
export type GameSettingsBody = z.infer<typeof GameSettingsBody>;

export const ACHIEVEMENT_ICONS = [
  "trophy",
  "star",
  "map",
  "footprints",
  "flame",
  "coffee",
  "compass",
  "crown",
] as const;
export const ACHIEVEMENT_CRITERIA = [
  "visits",
  "distinct_businesses",
  "checkpoints",
  "hunts_completed",
  "challenges_completed",
  "streak_days",
] as const;

export const AchievementBody = z.object({
  name: z.string().trim().min(3, "Use at least 3 characters").max(40),
  description: z.string().trim().min(5, "Say how to earn it").max(140),
  icon: z.enum(ACHIEVEMENT_ICONS),
  criterion: z.enum(ACHIEVEMENT_CRITERIA),
  threshold: int(1, 1000, "Target"),
  xp: int(0, 5000, "Bonus XP"),
  secret: z.boolean().default(false),
});
export type AchievementBody = z.infer<typeof AchievementBody>;
