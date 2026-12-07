import { z } from "zod";

export const RANGE_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;

export const RangeQuery = z.object({
  range: z.enum(["7d", "30d", "90d"]).default("30d"),
});
export type RangeQuery = z.infer<typeof RangeQuery>;

export const FailedJobsQuery = z.object({
  includeReplayed: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});
export type FailedJobsQuery = z.infer<typeof FailedJobsQuery>;
