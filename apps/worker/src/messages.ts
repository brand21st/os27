import {
  type MessageChannel,
  type OutgoingMessage,
  type RenderedMessage,
  renderMessage,
} from "@engage/flows";
import type pg from "pg";
import type { Logger } from "pino";
import { z } from "zod";

// Delivers messages queued by flow message steps. The database decides who may be messaged
// (consent, opt-out, contact details) when it queues and again when it leases; this module
// only renders and hands messages to a provider, then records the outcome.

/** A provider failure. `permanent` stops retries (bad address, rejected template, …). */
export class SendError extends Error {
  constructor(
    message: string,
    readonly permanent = false,
  ) {
    super(message);
  }
}

export interface MessageSender {
  /** Stored with each message (e.g. "log", "vachat", "resend", "webpush"). */
  readonly name: string;
  /** Returns the provider's message id. Throws `SendError` on failure. */
  send(to: string, message: RenderedMessage): Promise<{ providerMessageId: string }>;
}

/**
 * Test sender: writes a line to the log (never the address or the text) and reports success.
 * Messages it "sends" are counted as test-only in insights. Nothing reaches a real person.
 */
export class LogSender implements MessageSender {
  readonly name = "log";
  constructor(private readonly log: Logger) {}
  send(to: string, message: RenderedMessage) {
    const providerMessageId = `log-${crypto.randomUUID()}`;
    this.log.info(
      {
        channel: message.channel,
        to: message.channel === "push" ? pushDevices(to) : maskAddress(to),
        providerMessageId,
      },
      "message logged (test sender, not delivered)",
    );
    return Promise.resolve({ providerMessageId });
  }
}

const Outgoing: z.ZodType<OutgoingMessage> = z.discriminatedUnion("channel", [
  z.object({ channel: z.literal("email"), subject: z.string().min(1), body: z.string().min(1) }),
  z.object({ channel: z.literal("sms"), body: z.string().min(1) }),
  z.object({
    channel: z.literal("whatsapp"),
    template: z.string().min(1),
    language: z.string().min(1),
    variables: z.array(z.string()),
  }),
  z.object({
    channel: z.literal("push"),
    title: z.string().min(1),
    body: z.string().min(1),
    url: z.string().optional(),
  }),
]);

interface ClaimedMessage {
  id: string;
  channel: string;
  recipient: string | null;
  content: unknown;
  customer_name: string;
  campaign_name: string;
  unsubscribe_token: string;
  attempts: number;
}

export interface DispatchResult {
  sent: number;
  retry: number;
  failed: number;
}

export class MessageDispatcher {
  constructor(
    private readonly db: pg.Pool,
    private readonly sender: MessageSender,
    private readonly log: Logger,
    private readonly options: {
      publicWebUrl: string;
      leaseSeconds?: number;
      /** Senders for particular channels (e.g. web push); others use `sender`. */
      channels?: Partial<Record<MessageChannel, MessageSender>>;
    },
  ) {}

  private senderFor(channel: string): MessageSender {
    return this.options.channels?.[channel as MessageChannel] ?? this.sender;
  }

  /** Sends one batch of due messages. Returns what happened to each. */
  async dispatch(limit = 50): Promise<DispatchResult> {
    const { rows } = await this.db.query<ClaimedMessage>(
      "select * from public.engage_flow_claim_messages($1, $2)",
      [limit, this.options.leaseSeconds ?? 60],
    );
    const result: DispatchResult = { sent: 0, retry: 0, failed: 0 };
    for (const row of rows) {
      const outcome = await this.deliver(row);
      result[outcome === "sent" ? "sent" : outcome === "retry" ? "retry" : "failed"] += 1;
    }
    return result;
  }

  private async deliver(row: ClaimedMessage): Promise<string> {
    const sender = this.senderFor(row.channel);
    const parsed = Outgoing.safeParse(row.content);
    if (!parsed.success || parsed.data.channel !== row.channel || !row.recipient) {
      return this.record(sender, row.id, false, "Message content or recipient is not valid.", true);
    }
    const unsubscribeUrl = new URL(
      `/u/${row.unsubscribe_token}`,
      this.options.publicWebUrl,
    ).toString();
    const rendered = renderMessage(
      parsed.data,
      { name: row.customer_name, campaign: row.campaign_name },
      unsubscribeUrl,
    );
    try {
      const { providerMessageId } = await sender.send(row.recipient, rendered);
      return this.record(sender, row.id, true, null, false, providerMessageId);
    } catch (error) {
      const permanent = error instanceof SendError && error.permanent;
      const message = error instanceof Error ? error.message : "Send failed";
      this.log.warn(
        {
          messageId: row.id,
          channel: row.channel,
          attempt: row.attempts + 1,
          permanent,
          err: message,
        },
        "message send failed",
      );
      return this.record(sender, row.id, false, message, permanent);
    }
  }

  private async record(
    sender: MessageSender,
    id: string,
    ok: boolean,
    error: string | null,
    permanent: boolean,
    providerMessageId: string | null = null,
  ): Promise<string> {
    const { rows } = await this.db.query<{ r: string }>(
      "select public.engage_flow_message_result($1, $2, $3, $4, $5, $6) as r",
      [id, ok, sender.name, providerMessageId, error, permanent],
    );
    return rows[0]?.r ?? "stale";
  }
}

/** A push recipient (JSON list of subscriptions) as "2 devices", never the endpoints. */
function pushDevices(to: string): string {
  try {
    const list: unknown = JSON.parse(to);
    const n = Array.isArray(list) ? list.length : 0;
    return `${n} device${n === 1 ? "" : "s"}`;
  } catch {
    return "0 devices";
  }
}

/** "asha@example.com" → "a***@example.com"; "+919876543210" → "*********3210". */
export function maskAddress(to: string): string {
  const at = to.indexOf("@");
  if (at > 0) return `${to[0]}***${to.slice(at)}`;
  return to.length <= 4 ? "****" : `${"*".repeat(to.length - 4)}${to.slice(-4)}`;
}
