import { createHmac } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress, type LookupAllOptions } from "node:dns";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { isPrivateAddress, webhookUrlProblem } from "@engage/flows";
import type pg from "pg";
import type { Logger } from "pino";

// Sends "Webhook request" steps' calls (phase 10). Each request is a POST of a small JSON body
// to the organiser's https address, signed with the campaign's secret. The worker never
// follows redirects, refuses addresses that resolve to private networks, ignores response
// bodies, and logs ids and outcomes only (never the address, body or secret).

export const WEBHOOK_USER_AGENT = "EngageOS-Webhooks/1";

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, as receivers check it. */
export function signWebhook(secret: string, body: string, timestamp: number): string {
  const v1 = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${v1}`;
}

export interface WebhookDelivery {
  url: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
}

export type WebhookOutcome =
  | { ok: true; status: number }
  | { ok: false; status: number | null; reason: string; retry: boolean };

/** Sends one request. Swappable in tests. */
export type WebhookTransport = (delivery: WebhookDelivery) => Promise<WebhookOutcome>;

/** How a response status counts: 2xx delivered; 408, 425, 429 and 5xx retried; others final. */
export function classifyStatus(status: number): WebhookOutcome {
  if (status >= 200 && status < 300) return { ok: true, status };
  if (status >= 300 && status < 400) return { ok: false, status, reason: "redirect", retry: false };
  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    return { ok: false, status, reason: "http_error", retry: true };
  }
  return { ok: false, status, reason: "rejected", retry: false };
}

class BlockedAddressError extends Error {
  readonly code = "EBLOCKED";
  constructor() {
    super("The address resolves to a private network.");
  }
}

type Resolver = (
  hostname: string,
  options: LookupAllOptions,
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

/**
 * A DNS lookup for https.request that refuses the connection when any address the host name
 * resolves to is private, so a public name pointing at an internal service is refused too
 * (checked at connect time, which also covers DNS rebinding).
 */
export function guardedLookup(
  resolve: Resolver = dnsLookup as unknown as Resolver,
): LookupFunction {
  return ((hostname: string, options: { all?: boolean; family?: number }, callback: unknown) => {
    const cb = callback as (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void;
    resolve(hostname, { ...options, all: true } as LookupAllOptions, (err, addresses) => {
      if (err) return cb(err, "", 0);
      if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
        return cb(new BlockedAddressError(), "", 0);
      }
      if (options.all) return cb(null, addresses);
      return cb(null, addresses[0]!.address, addresses[0]!.family);
    });
  }) as LookupFunction;
}

/** The real transport: https only, no redirects, no keep-alive, a hard time limit. */
export function httpsTransport(resolve?: Resolver): WebhookTransport {
  const lookup = guardedLookup(resolve);
  return (d) =>
    new Promise<WebhookOutcome>((done) => {
      if (webhookUrlProblem(d.url)) {
        done({ ok: false, status: null, reason: "blocked_address", retry: false });
        return;
      }
      let settled = false;
      const finish = (outcome: WebhookOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        done(outcome);
      };
      const req = https.request(
        d.url,
        {
          method: "POST",
          agent: false,
          lookup,
          headers: { ...d.headers, "content-length": String(Buffer.byteLength(d.body)) },
        },
        (res) => {
          // The body is never read or stored.
          res.resume();
          finish(classifyStatus(res.statusCode ?? 0));
          res.destroy();
        },
      );
      const timer = setTimeout(() => {
        req.destroy();
        finish({ ok: false, status: null, reason: "timeout", retry: true });
      }, d.timeoutMs);
      req.on("error", (err: NodeJS.ErrnoException) => {
        finish(
          err.code === "EBLOCKED"
            ? { ok: false, status: null, reason: "blocked_address", retry: false }
            : { ok: false, status: null, reason: "network", retry: true },
        );
      });
      req.end(d.body);
    });
}

interface ClaimedRequest {
  id: string;
  organization_id: string;
  url: string;
  event: string;
  secret: string;
  payload: unknown;
  attempts: number;
}

export interface WebhookRunResult {
  delivered: number;
  failed: number;
  retry: number;
  stale: number;
}

export class WebhookRunner {
  constructor(
    private readonly db: pg.Pool,
    private readonly transport: WebhookTransport,
    private readonly log: Logger,
    private readonly options: { timeoutMs: number; leaseSeconds?: number },
    private readonly now: () => Date = () => new Date(),
  ) {}

  async run(limit = 20): Promise<WebhookRunResult> {
    const { rows } = await this.db.query<ClaimedRequest>(
      "select * from public.engage_flow_claim_webhooks($1, $2)",
      [limit, this.options.leaseSeconds ?? Math.ceil(this.options.timeoutMs / 1000) + 50],
    );
    const result: WebhookRunResult = { delivered: 0, failed: 0, retry: 0, stale: 0 };
    // Requests go out side by side; each has its own time limit, well inside the lease.
    const outcomes = await Promise.all(rows.map((row) => this.deliver(row)));
    for (const o of outcomes) {
      if (o === "delivered" || o === "failed" || o === "retry") result[o] += 1;
      else result.stale += 1;
    }
    return result;
  }

  private async deliver(row: ClaimedRequest): Promise<string> {
    const body = JSON.stringify(row.payload);
    const timestamp = Math.floor(this.now().getTime() / 1000);
    let outcome: WebhookOutcome;
    try {
      outcome = await this.transport({
        url: row.url,
        body,
        timeoutMs: this.options.timeoutMs,
        headers: {
          "content-type": "application/json",
          "user-agent": WEBHOOK_USER_AGENT,
          "engage-event": row.event,
          "engage-delivery": row.id,
          "engage-signature": signWebhook(row.secret, body, timestamp),
        },
      });
    } catch {
      outcome = { ok: false, status: null, reason: "network", retry: true };
    }
    const { rows } = await this.db.query<{ r: string }>(
      "select public.engage_flow_webhook_result($1::uuid, $2, $3, $4, $5) as r",
      [
        row.id,
        outcome.ok,
        outcome.status,
        outcome.ok ? null : outcome.reason,
        outcome.ok ? false : outcome.retry,
      ],
    );
    const r = rows[0]?.r ?? "stale";
    this.log.debug(
      {
        requestId: row.id,
        organizationId: row.organization_id,
        attempt: row.attempts,
        status: outcome.status,
        reason: outcome.ok ? null : outcome.reason,
        result: r,
      },
      "webhook request sent",
    );
    return r;
  }
}
