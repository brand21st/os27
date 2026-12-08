/*
 * Demo API keys and webhook endpoints per demo organisation. Demo mode never sends HTTP
 * requests: a test event is recorded as "not sent" with the exact body the API would sign.
 * Seeded deliveries are history. Secrets made here start with eos_demo_ / whsec_demo_ and only
 * exist in this browser tab.
 */
import type {
  ApiKey,
  ApiKeyInput,
  CreatedApiKey,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEvent,
  WebhookParsed,
} from "./contracts";
import { DEMO_USER } from "./demo";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();
const YOU = `${DEMO_USER.firstName} ${DEMO_USER.lastName}`;

export const MAX_ACTIVE_KEYS = 10;
export const MAX_ENDPOINTS = 5;
export const AUTO_DISABLE_AFTER = 20;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
function random(n: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

/* ---------- Payloads ---------- */

const SAMPLE: Record<WebhookEvent, (i: number) => Record<string, unknown>> = {
  "campaign.published": () => ({ campaign_id: "c1", version: 3 }),
  "campaign.ended": () => ({ campaign_id: "c5", reason: "schedule" }),
  "customer.created": (i) => ({ customer_id: `cu-${1200 + i}`, source: "qr_entry" }),
  "customer.consent_changed": (i) => ({
    customer_id: `cu-${1100 + i}`,
    channel: "whatsapp",
    granted: i % 3 !== 0,
  }),
  "checkpoint.verified": (i) => ({
    customer_id: `cu-${1000 + i}`,
    hunt_id: "h1",
    checkpoint: (i % 5) + 1,
    verified_by: "merchant",
  }),
  "reward.claimed": (i) => ({ claim_id: `cl-${700 + i}`, reward_id: "r-tote" }),
  "reward.redeemed": (i) => ({ claim_id: `cl-${690 + i}`, reward_id: "r-tote" }),
  "coupon.redeemed": (i) => ({ coupon_id: "cp-weekend", code_last4: String(4000 + i * 7) }),
};

function payload(orgId: string, event: WebhookEvent, at: number, i: number) {
  return JSON.stringify(
    {
      id: `evt_${(at / 1000).toString(36)}${i}`,
      type: event,
      created: iso(at),
      organization_id: orgId,
      data: SAMPLE[event](i),
    },
    null,
    2,
  );
}

/* ---------- Seed ---------- */

interface EndpointState extends WebhookEndpoint {
  deliveries: WebhookDelivery[];
}
interface State {
  keys: ApiKey[];
  endpoints: EndpointState[];
}

type Outcome = [hoursAgo: number, code: number | null, ms: number | null, error?: string];

function history(
  orgId: string,
  endpointId: string,
  events: WebhookEvent[],
  outcomes: Outcome[],
): WebhookDelivery[] {
  return outcomes.map(([h, code, ms, error], i) => {
    const at = DEMO_NOW - h * HOUR;
    const event = events[i % events.length];
    const ok = code !== null && code >= 200 && code < 300;
    return {
      id: `dl-${endpointId}-${i + 1}`,
      endpointId,
      event,
      at: iso(at),
      status: ok ? "succeeded" : "failed",
      responseCode: code,
      durationMs: ms,
      attempt: ok ? 1 : 1 + (i % 3),
      payload: payload(orgId, event, at, i),
      error: ok ? null : (error ?? `The endpoint answered ${code}`),
    };
  });
}

function endpoint(
  orgId: string,
  base: Omit<EndpointState, "deliveries" | "lastDelivery" | "failureStreak">,
  outcomes: Outcome[],
): EndpointState {
  const deliveries = history(orgId, base.id, base.events, outcomes);
  let streak = 0;
  for (const d of deliveries) {
    if (d.status !== "failed") break;
    streak++;
  }
  const last = deliveries[0];
  return {
    ...base,
    deliveries,
    failureStreak: base.autoDisabled ? AUTO_DISABLE_AFTER : streak,
    lastDelivery: last
      ? { at: last.at, status: last.status, responseCode: last.responseCode }
      : null,
  };
}

const ok = (h: number, ms = 120): Outcome => [h, 200, ms];

function seed(orgId: string): State {
  if (orgId === "demo-festival") {
    return {
      keys: [
        {
          id: "key-site",
          name: "Festival website",
          prefix: "eos_live_7Hk2",
          scopes: ["campaigns:read", "rewards:read", "analytics:read"],
          createdAt: iso(DEMO_NOW - 120 * DAY),
          createdBy: "Lakshmi Nair",
          lastUsedAt: iso(DEMO_NOW - 2 * HOUR),
          expiresAt: null,
          revokedAt: null,
        },
        {
          id: "key-tickets",
          name: "Ticketing sync",
          prefix: "eos_live_Qm4x",
          scopes: ["customers:read", "campaigns:read"],
          createdAt: iso(DEMO_NOW - 65 * DAY),
          createdBy: YOU,
          lastUsedAt: iso(DEMO_NOW - 26 * HOUR),
          expiresAt: iso(DEMO_NOW + 25 * DAY),
          revokedAt: null,
        },
        {
          id: "key-kiosk",
          name: "Old kiosk app",
          prefix: "eos_live_b9Tr",
          scopes: ["coupons:redeem"],
          createdAt: iso(DEMO_NOW - 300 * DAY),
          createdBy: "Lakshmi Nair",
          lastUsedAt: iso(DEMO_NOW - 46 * DAY),
          expiresAt: null,
          revokedAt: iso(DEMO_NOW - 40 * DAY),
        },
      ],
      endpoints: [
        endpoint(
          orgId,
          {
            id: "wh-prizes",
            url: "https://hooks.festival.demo.invalid/engage",
            description: "Prize desk screen",
            events: ["reward.claimed", "reward.redeemed", "checkpoint.verified"],
            status: "active",
            autoDisabled: false,
            secretPrefix: "whsec_3fJ8",
            createdAt: iso(DEMO_NOW - 90 * DAY),
            secretRotatedAt: null,
          },
          [
            ok(0.4, 98),
            ok(1.1, 143),
            ok(2.5, 110),
            ok(3, 95),
            [5, 502, 1204, "The endpoint answered 502 Bad Gateway"],
            ok(5.1, 160),
            ok(8, 101),
            ok(12, 87),
            ok(20, 133),
            ok(26, 120),
            ok(31, 99),
            ok(44, 141),
          ],
        ),
        endpoint(
          orgId,
          {
            id: "wh-crm",
            url: "https://crm.festival.demo.invalid/webhooks/engage",
            description: "Volunteer CRM",
            events: ["customer.created", "customer.consent_changed"],
            status: "active",
            autoDisabled: false,
            secretPrefix: "whsec_Lp2c",
            createdAt: iso(DEMO_NOW - 30 * DAY),
            secretRotatedAt: iso(DEMO_NOW - 9 * DAY),
          },
          [
            [1, 500, 410],
            [3, 500, 388],
            [6, 500, 402],
            [9, 500, 395],
            [14, null, 10000, "Timed out after 10 seconds"],
            [19, 500, 420],
            ok(30, 230),
            ok(41, 210),
            ok(55, 198),
          ],
        ),
      ],
    };
  }
  return {
    keys: [
      {
        id: "key-pos",
        name: "POS integration",
        prefix: "eos_live_Zr8n",
        scopes: ["coupons:redeem", "rewards:read"],
        createdAt: iso(DEMO_NOW - 80 * DAY),
        createdBy: "Priya Shah",
        lastUsedAt: iso(DEMO_NOW - 0.2 * HOUR),
        expiresAt: iso(DEMO_NOW + 285 * DAY),
        revokedAt: null,
      },
    ],
    endpoints: [
      endpoint(
        orgId,
        {
          id: "wh-pos",
          url: "https://pos.retail.demo.invalid/engage/hooks",
          description: "Till receipts",
          events: ["coupon.redeemed"],
          status: "disabled",
          autoDisabled: true,
          secretPrefix: "whsec_9xKd",
          createdAt: iso(DEMO_NOW - 70 * DAY),
          secretRotatedAt: null,
        },
        Array.from({ length: 12 }, (_, i): Outcome => [
          30 + i * 4,
          null,
          180,
          "Couldn’t connect: certificate expired",
        ]),
      ),
    ],
  };
}

const store: Record<string, State> = {};
const state = (orgId: string) => (store[orgId] ??= seed(orgId));

/** Strictly increasing demo clock for writes, so new rows sort first. */
let last = DEMO_NOW;
const now = () => (last = Math.max(last + 1000, DEMO_NOW));

function strip(e: EndpointState): WebhookEndpoint {
  const { deliveries, ...rest } = e;
  void deliveries;
  return structuredClone(rest);
}
const host = (url: string) => new URL(url).host;
const target = (e: WebhookEndpoint) => ({ type: "webhook", id: e.id, name: host(e.url) });

function findEndpoint(orgId: string, id: string) {
  const e = state(orgId).endpoints.find((x) => x.id === id);
  if (!e) throw new Error("That endpoint no longer exists.");
  return e;
}

/* ---------- Reads ---------- */

export function demoApiKeys(orgId: string) {
  return structuredClone(state(orgId).keys);
}

export function demoWebhooks(orgId: string) {
  return state(orgId).endpoints.map(strip);
}

export function demoWebhook(orgId: string, id: string) {
  const e = state(orgId).endpoints.find((x) => x.id === id);
  return e ? strip(e) : null;
}

export function demoDeliveries(orgId: string, id: string) {
  return structuredClone(findEndpoint(orgId, id).deliveries);
}

/* ---------- API keys ---------- */

export const isKeyActive = (k: ApiKey, at: number) =>
  !k.revokedAt && (!k.expiresAt || Date.parse(k.expiresAt) > at);

export function createDemoKey(orgId: string, input: ApiKeyInput): CreatedApiKey {
  const s = state(orgId);
  const t = now();
  if (s.keys.filter((k) => isKeyActive(k, t)).length >= MAX_ACTIVE_KEYS)
    throw new Error(`You can have ${MAX_ACTIVE_KEYS} active keys. Revoke one you no longer use.`);
  const name = input.name.trim();
  if (s.keys.some((k) => !k.revokedAt && k.name.toLowerCase() === name.toLowerCase()))
    throw new Error(`An active key is already called “${name}”.`);
  const secret = `eos_demo_${random(32)}`;
  const key: ApiKey = {
    id: `key-${t.toString(36)}`,
    name,
    prefix: secret.slice(0, 13),
    scopes: [...input.scopes],
    createdAt: iso(t),
    createdBy: YOU,
    lastUsedAt: null,
    expiresAt: input.expiresInDays === "never" ? null : iso(t + Number(input.expiresInDays) * DAY),
    revokedAt: null,
  };
  s.keys.unshift(key);
  recordDemoAudit(orgId, {
    action: "api_key.created",
    category: "integrations",
    summary: `Created the API key ${name} (${key.prefix}…) with ${input.scopes.join(", ")}`,
  });
  return { key: structuredClone(key), secret };
}

export function revokeDemoKey(orgId: string, id: string) {
  const k = state(orgId).keys.find((x) => x.id === id);
  if (!k) throw new Error("That key no longer exists.");
  if (k.revokedAt) throw new Error("That key is already revoked.");
  k.revokedAt = iso(now());
  recordDemoAudit(orgId, {
    action: "api_key.revoked",
    category: "integrations",
    summary: `Revoked the API key ${k.name} (${k.prefix}…)`,
  });
  return structuredClone(k);
}

/* ---------- Webhooks ---------- */

function checkUrl(s: State, url: string, except?: string) {
  if (s.endpoints.some((e) => e.id !== except && e.url === url))
    throw new Error("An endpoint with that URL already exists.");
}

export function createDemoWebhook(orgId: string, input: WebhookParsed) {
  const s = state(orgId);
  if (s.endpoints.length >= MAX_ENDPOINTS)
    throw new Error(`You can have ${MAX_ENDPOINTS} endpoints. Delete one you no longer use.`);
  checkUrl(s, input.url);
  const t = now();
  const secret = `whsec_demo_${random(32)}`;
  const e: EndpointState = {
    id: `wh-${t.toString(36)}`,
    url: input.url,
    description: input.description || null,
    events: [...input.events],
    status: "active",
    autoDisabled: false,
    secretPrefix: secret.slice(0, 15),
    createdAt: iso(t),
    secretRotatedAt: null,
    lastDelivery: null,
    failureStreak: 0,
    deliveries: [],
  };
  s.endpoints.push(e);
  recordDemoAudit(orgId, {
    action: "webhook.created",
    category: "integrations",
    summary: `Added a webhook endpoint for ${input.events.length} event${input.events.length === 1 ? "" : "s"}`,
    target: target(e),
  });
  return { endpoint: strip(e), secret };
}

export function updateDemoWebhook(orgId: string, id: string, input: WebhookParsed) {
  const s = state(orgId);
  const e = findEndpoint(orgId, id);
  checkUrl(s, input.url, id);
  const changes = [
    e.url !== input.url && "URL",
    (e.description ?? "") !== input.description && "description",
    [...e.events].sort().join() !== [...input.events].sort().join() && "events",
  ].filter(Boolean) as string[];
  if (changes.length === 0) return strip(e);
  Object.assign(e, {
    url: input.url,
    description: input.description || null,
    events: [...input.events],
  });
  recordDemoAudit(orgId, {
    action: "webhook.updated",
    category: "integrations",
    summary: `Changed the ${changes.length > 1 ? `${changes.slice(0, -1).join(", ")} and ${changes.at(-1)}` : changes[0]} of a webhook endpoint`,
    target: target(e),
  });
  return strip(e);
}

export function setDemoWebhookStatus(orgId: string, id: string, status: WebhookEndpoint["status"]) {
  const e = findEndpoint(orgId, id);
  if (e.status === status) return strip(e);
  e.status = status;
  if (status === "active") {
    // Turning it back on starts the failure count again.
    e.autoDisabled = false;
    e.failureStreak = 0;
  }
  recordDemoAudit(orgId, {
    action: status === "active" ? "webhook.enabled" : "webhook.disabled",
    category: "integrations",
    summary:
      status === "active" ? "Turned a webhook endpoint back on" : "Paused a webhook endpoint",
    target: target(e),
  });
  return strip(e);
}

export function rotateDemoSecret(orgId: string, id: string) {
  const e = findEndpoint(orgId, id);
  const secret = `whsec_demo_${random(32)}`;
  e.secretPrefix = secret.slice(0, 15);
  e.secretRotatedAt = iso(now());
  recordDemoAudit(orgId, {
    action: "webhook.secret_rotated",
    category: "integrations",
    summary: "Rotated the signing secret of a webhook endpoint",
    target: target(e),
  });
  return { endpoint: strip(e), secret };
}

export function deleteDemoWebhook(orgId: string, id: string) {
  const s = state(orgId);
  const e = findEndpoint(orgId, id);
  s.endpoints = s.endpoints.filter((x) => x.id !== id);
  recordDemoAudit(orgId, {
    action: "webhook.deleted",
    category: "integrations",
    summary: `Deleted the webhook endpoint ${e.url}`,
  });
  return strip(e);
}

/** Records what would be sent. Demo mode makes no network request. */
export function sendDemoTest(orgId: string, id: string, event: WebhookEvent) {
  const e = findEndpoint(orgId, id);
  if (e.status !== "active") throw new Error("Turn the endpoint on before sending a test.");
  const t = now();
  const d: WebhookDelivery = {
    id: `dl-${id}-${t.toString(36)}`,
    endpointId: id,
    event,
    at: iso(t),
    status: "not_sent",
    responseCode: null,
    durationMs: null,
    attempt: 1,
    payload: payload(orgId, event, t, 0).replace('"data": {', '"test": true,\n  "data": {'),
    error: "Demo mode: nothing was sent. This is the body the API would sign and POST.",
  };
  e.deliveries.unshift(d);
  return structuredClone(d);
}
