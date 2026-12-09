import { z } from "zod";

export const CONSENT_CHANNELS = ["email", "sms", "whatsapp"] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];
export const PURPOSE_OF: Record<ConsentChannel, string> = {
  email: "marketing_email",
  sms: "marketing_sms",
  whatsapp: "marketing_whatsapp",
};

export const ListCustomersQuery = z.object({
  q: z.string().trim().max(200).optional(),
  activity: z.enum(["new", "active", "lapsed"]).optional(),
  /** Loyalty tiers arrive with the loyalty programme; until then only "none" narrows the list. */
  tier: z.string().trim().max(40).optional(),
  consent: z.enum(["reachable", "unreachable"]).optional(),
  sort: z.enum(["recent", "balance", "earned", "joined"]).default("recent"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListCustomersQuery = z.infer<typeof ListCustomersQuery>;

export const WithdrawConsentBody = z.object({
  channel: z.enum(CONSENT_CHANNELS),
  note: z.string().trim().min(3, "Say how the customer asked").max(200),
});
export type WithdrawConsentBody = z.infer<typeof WithdrawConsentBody>;
