import { SegmentDefinition } from "@engage/flows";
import { z } from "zod";

const Name = z
  .string()
  .trim()
  .min(2, "Name the segment.")
  .max(60, "Keep the name under 60 characters.");
const Description = z.string().trim().max(300, "Keep it under 300 characters.");

export const CreateSegmentBody = z.object({
  name: Name,
  description: Description.optional(),
  definition: SegmentDefinition,
});
export type CreateSegmentBody = z.infer<typeof CreateSegmentBody>;

export const UpdateSegmentBody = z
  .object({
    name: Name.optional(),
    description: Description.nullable().optional(),
    definition: SegmentDefinition.optional(),
    /** Archived segments match nobody; segment steps that use them take their "no" path. */
    status: z.enum(["active", "archived"]).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Nothing to change.");
export type UpdateSegmentBody = z.infer<typeof UpdateSegmentBody>;

export const PreviewSegmentBody = z.object({ definition: SegmentDefinition });
export type PreviewSegmentBody = z.infer<typeof PreviewSegmentBody>;

export const ListSegmentsQuery = z.object({
  status: z.enum(["active", "archived"]).default("active"),
});
export type ListSegmentsQuery = z.infer<typeof ListSegmentsQuery>;
