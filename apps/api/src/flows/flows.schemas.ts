import { z } from "zod";

// The graph itself is checked by @engage/flows (validateFlow), which reports issues per node.
// Here we only bound the request.

export const SaveFlowBody = z.object({
  /** The revision the editor loaded (0 when the campaign had no flow yet). */
  revision: z.number().int().min(0),
  graph: z.unknown(),
});
export type SaveFlowBody = z.infer<typeof SaveFlowBody>;

export const ValidateFlowBody = z.object({
  graph: z.unknown(),
  forPublish: z.boolean().default(false),
});
export type ValidateFlowBody = z.infer<typeof ValidateFlowBody>;

export const PublishFlowBody = z.object({
  /** Publishes exactly the draft the user reviewed. */
  revision: z.number().int().min(1),
});
export type PublishFlowBody = z.infer<typeof PublishFlowBody>;

export const VersionParam = z.coerce.number().int().min(1).max(1_000_000);
