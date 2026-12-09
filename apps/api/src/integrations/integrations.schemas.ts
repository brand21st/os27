import { isIP } from "node:net";
import { apiScopes } from "@engage/database";
import { z } from "zod";

// Mirrors `ApiKeyInput` and `WebhookInput` in apps/web/lib/dashboard/contracts.ts. The database
// checks the same rules again, and the worker re-checks each address when it sends.

export const ALL_WEBHOOK_EVENTS = [
  "campaign.published",
  "campaign.ended",
  "customer.created",
  "customer.consent_changed",
  "checkpoint.verified",
  "reward.claimed",
  "reward.redeemed",
  "coupon.redeemed",
] as const;
/** In the contract but with no source event yet, so nothing would ever be sent. */
export const UNAVAILABLE_WEBHOOK_EVENTS: ReadonlySet<string> = new Set([
  "campaign.ended",
  "customer.created",
]);

export const ApiKeyBody = z.object({
  name: z.string().trim().min(2, "Give the key a name you’ll recognise").max(60),
  scopes: z
    .array(z.enum(apiScopes))
    .min(1, "Choose at least one permission")
    .transform((s) => [...new Set(s)]),
  expiresInDays: z.enum(["30", "90", "365", "never"]),
});
export type ApiKeyBody = z.output<typeof ApiKeyBody>;

const PRIVATE_NAME = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home\.arpa)$/i;

/** True for loopback, private, link-local, CGNAT and other non-public IPv4 addresses. */
export function isPrivateIPv4(ip: string): boolean {
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** A public https URL with no credentials in it. */
export function webhookUrlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Enter a full URL, like https://example.com/hooks/engage";
  }
  if (url.protocol !== "https:") return "Use an https:// URL";
  if (url.username || url.password) return "Leave the username and password out of the URL";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const ipVersion = isIP(host);
  if (
    PRIVATE_NAME.test(host) ||
    (ipVersion === 0 && !host.includes(".")) ||
    ipVersion === 6 ||
    (ipVersion === 4 && isPrivateIPv4(host))
  ) {
    return "Use a public address. Local and private network addresses can’t receive webhooks";
  }
  return null;
}

const WebhookUrl = z
  .string()
  .trim()
  .max(2048, "That URL is too long")
  .superRefine((v, ctx) => {
    const problem = webhookUrlProblem(v);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });

const Events = z
  .array(z.enum(ALL_WEBHOOK_EVENTS))
  .min(1, "Choose at least one event")
  .transform((e) => [...new Set(e)]);

export const WebhookBody = z.object({
  url: WebhookUrl,
  description: z.string().trim().max(120).default(""),
  events: Events,
});
export type WebhookBody = z.output<typeof WebhookBody>;

/** The full form, or `{ status }` alone to turn an endpoint on or off. */
export const WebhookPatchBody = z.union([
  z.object({ status: z.enum(["active", "disabled"]) }).strict(),
  WebhookBody,
]);
export type WebhookPatchBody = z.output<typeof WebhookPatchBody>;

export const WebhookTestBody = z.object({ event: z.enum(ALL_WEBHOOK_EVENTS) });
export type WebhookTestBody = z.output<typeof WebhookTestBody>;
