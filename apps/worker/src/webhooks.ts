import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import type pg from "pg";
import type { Logger } from "pino";
import type { Consumer } from "./consumers.js";

/**
 * Queues webhook deliveries for domain events that have a webhook counterpart. The mapping and
 * payloads live in the database (engage_webhook_event_for, engage_webhook_payload).
 */
export const webhooksConsumer: Consumer = {
  name: "webhooks",
  topics: new Set([
    "campaign.published",
    "consent.withdrawn",
    "visit.verified",
    "reward.claimed",
    "reward.redeemed",
    "coupon.redeemed",
  ]),
  async handle(db, job) {
    const { rows } = await db.query<{ applied: boolean }>(
      "select public.engage_consume_webhooks($1::uuid) as applied",
      [job.eventId],
    );
    return { applied: rows[0]?.applied ?? false };
  },
};

/** `Engage-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>` */
export function signature(secret: string, body: string, unixSeconds: number): string {
  const v1 = createHmac("sha256", secret).update(`${unixSeconds}.${body}`, "utf8").digest("hex");
  return `t=${unixSeconds},v1=${v1}`;
}

/** True for addresses that aren't on the public internet. */
export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (version === 6) {
    const v6 = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return (
      v6 === "::" ||
      v6 === "::1" ||
      v6.startsWith("fc") ||
      v6.startsWith("fd") ||
      /^fe[89ab]/.test(v6) ||
      v6.startsWith("ff") ||
      v6.startsWith("64:ff9b:") ||
      v6.startsWith("2001:db8")
    );
  }
  return true;
}

export interface Target {
  url: URL;
  /** The vetted address to connect to, so DNS can't change between check and connect. */
  address: string;
  family: 4 | 6;
}

/** Resolves a webhook URL to one public address, or explains why it can't be used. */
export async function resolveTarget(raw: string): Promise<Target | { error: string }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: "The endpoint URL is not valid." };
  }
  if (url.protocol !== "https:") return { error: "The endpoint must use https." };
  if (url.username || url.password) return { error: "The endpoint URL contains credentials." };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: { address: string; family: number }[];
  try {
    addresses = isIP(host)
      ? [{ address: host, family: isIP(host) }]
      : await lookup(host, { all: true, verbatim: true });
  } catch {
    return { error: `Couldn't resolve ${host}.` };
  }
  if (addresses.length === 0) return { error: `Couldn't resolve ${host}.` };
  // Every address must be public: a mixed answer is how rebinding attacks start.
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    return { error: `${host} points to a private network address; webhooks need a public one.` };
  }
  const first = addresses[0]!;
  return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}

export interface PostResult {
  status: number;
}

/** Sends one POST. Rejects on network errors and timeouts. Never follows redirects. */
export type Post = (
  target: Target,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
) => Promise<PostResult>;

export const httpsPost: Post = (target, headers, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    const req = request(
      {
        protocol: "https:",
        hostname: target.url.hostname.replace(/^\[|\]$/g, ""),
        port: target.url.port || 443,
        path: `${target.url.pathname}${target.url.search}`,
        method: "POST",
        headers: { ...headers, "content-length": Buffer.byteLength(body) },
        servername: isIP(target.url.hostname) ? undefined : target.url.hostname,
        lookup: (_host, _opts, cb) => cb(null, target.address, target.family),
        timeout: timeoutMs,
      },
      (res) => {
        // The body isn't used; read at most a little of it so the socket can close.
        let read = 0;
        res.on("data", (chunk: Buffer) => {
          read += chunk.length;
          if (read > 65_536) res.destroy();
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
        res.on("close", () => resolve({ status: res.statusCode ?? 0 }));
        res.on("error", () => resolve({ status: res.statusCode ?? 0 }));
      },
    );
    req.on("timeout", () => req.destroy(new Error(`No response within ${timeoutMs / 1000}s.`)));
    req.on("error", reject);
    req.end(body);
  });

interface ClaimedDelivery {
  id: string;
  endpoint_id: string;
  url: string;
  secret: string;
  event: string;
  payload: string;
  attempt: number;
}

export interface SenderOptions {
  batchSize: number;
  leaseSeconds: number;
  intervalMs: number;
  timeoutMs: number;
  maxAttempts: number;
}

/**
 * Sends queued webhook deliveries. Deliveries are leased with SKIP LOCKED
 * (engage_webhook_claim), so several workers can send at once; each result is recorded with
 * engage_webhook_record, which schedules retries and disables endpoints that keep failing.
 * Any 2xx counts as delivered.
 */
export class WebhookSender {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = true;

  constructor(
    private readonly db: pg.Pool,
    private readonly options: SenderOptions,
    private readonly log: Logger,
    private readonly post: Post = httpsPost,
    private readonly resolve: (url: string) => Promise<Target | { error: string }> = resolveTarget,
    private readonly now: () => number = Date.now,
  ) {}

  start() {
    this.stopped = false;
    this.schedule(0);
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running;
  }

  /** One pass. Returns how many deliveries were leased. */
  async tick(): Promise<number> {
    const { rows } = await this.db.query<ClaimedDelivery>(
      `select id::text, endpoint_id::text, url, secret, event, payload, attempt
       from public.engage_webhook_claim($1, $2)`,
      [this.options.batchSize, this.options.leaseSeconds],
    );
    await Promise.all(rows.map((d) => this.deliver(d)));
    return rows.length;
  }

  private async deliver(d: ClaimedDelivery) {
    const started = this.now();
    let ok = false;
    let code: number | null = null;
    let error: string | null = null;
    let sent = false;
    const target = await this.resolve(d.url);
    if ("error" in target) {
      error = target.error;
    } else {
      sent = true;
      try {
        const res = await this.post(
          target,
          {
            "content-type": "application/json",
            "user-agent": "Engage-Webhooks/1.0",
            "engage-event": d.event,
            "engage-delivery": d.id,
            "engage-signature": signature(d.secret, d.payload, Math.floor(this.now() / 1000)),
          },
          d.payload,
          this.options.timeoutMs,
        );
        code = res.status >= 100 && res.status <= 599 ? res.status : null;
        ok = res.status >= 200 && res.status < 300;
        if (!ok) {
          error =
            res.status >= 300 && res.status < 400
              ? `Redirected (HTTP ${res.status}); webhooks don't follow redirects.`
              : `The endpoint answered HTTP ${res.status}.`;
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }
    const duration = sent ? this.now() - started : null;
    const { rows } = await this.db.query<{ s: string }>(
      "select public.engage_webhook_record($1::uuid, $2, $3, $4, $5, $6, $7) as s",
      [d.id, d.attempt, ok, code, duration, error, this.options.maxAttempts],
    );
    const outcome = rows[0]?.s;
    const level = outcome === "failed" ? "warn" : "debug";
    this.log[level](
      {
        deliveryId: d.id,
        endpointId: d.endpoint_id,
        attempt: d.attempt,
        outcome,
        code,
        err: error,
      },
      "webhook delivery",
    );
  }

  private schedule(delay: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.tick()
        .then((n) => this.schedule(n >= this.options.batchSize ? 0 : this.options.intervalMs))
        .catch((error: unknown) => {
          this.log.error({ err: error }, "webhook pass failed");
          this.schedule(this.options.intervalMs * 5);
        });
    }, delay);
  }
}
