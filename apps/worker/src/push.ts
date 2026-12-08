import type { RenderedMessage } from "@engage/flows";
import type { Logger } from "pino";
import webpush from "web-push";
import { z } from "zod";
import { type MessageSender, SendError } from "./messages.js";

// Browser push through the Web Push protocol (VAPID). The database hands over the customer's
// active subscriptions as the recipient; endpoints are never logged.

const Recipients = z
  .array(
    z.object({
      id: z.uuid(),
      endpoint: z.url({ protocol: /^https$/ }),
      p256dh: z.string().min(1),
      auth: z.string().min(1),
    }),
  )
  .min(1)
  .max(5);

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** `mailto:` address or https URL the push services can contact. */
  subject: string;
}

/** What the service worker (apps/web/public/push-sw.js) receives. */
export interface PushPayload {
  title: string;
  body: string;
  url: string;
  unsubscribeUrl: string;
}

type Send = (
  subscription: webpush.PushSubscription,
  payload: string,
  options: webpush.RequestOptions,
) => Promise<unknown>;

export class WebPushSender implements MessageSender {
  readonly name = "webpush";

  constructor(
    private readonly vapid: VapidKeys,
    /** Called for each subscription the push service says no longer exists (404/410). */
    private readonly onGone: (subscriptionId: string) => Promise<void>,
    private readonly log: Logger,
    private readonly sendNotification: Send = (s, p, o) => webpush.sendNotification(s, p, o),
  ) {}

  async send(to: string, message: RenderedMessage) {
    if (message.channel !== "push") throw new SendError("Not a push message.", true);
    let list: z.infer<typeof Recipients>;
    try {
      list = Recipients.parse(JSON.parse(to));
    } catch {
      throw new SendError("No valid push subscriptions.", true);
    }
    const payload: PushPayload = {
      title: message.title,
      body: message.body,
      url: message.url,
      unsubscribeUrl: message.unsubscribeUrl,
    };
    const options: webpush.RequestOptions = {
      vapidDetails: this.vapid,
      TTL: 24 * 3600,
      urgency: "normal",
      timeout: 15_000,
    };

    let delivered = 0;
    let gone = 0;
    let failure: { status: number | null; message: string } | null = null;
    for (const sub of list) {
      try {
        await this.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          options,
        );
        delivered += 1;
      } catch (error) {
        const code = (error as { statusCode?: unknown } | null)?.statusCode;
        const status = typeof code === "number" ? code : null;
        if (status === 404 || status === 410) {
          gone += 1;
          await this.onGone(sub.id);
        } else {
          failure = {
            status,
            message: status ? `Push service answered ${status}` : "Push service unreachable",
          };
        }
      }
    }
    this.log.debug({ devices: list.length, delivered, gone }, "push sent");
    if (delivered > 0) {
      return { providerMessageId: `webpush-${delivered}/${list.length}-${crypto.randomUUID()}` };
    }
    if (!failure)
      throw new SendError("The customer's browsers no longer accept notifications.", true);
    // 400 (bad request), 403 (VAPID mismatch) and 413 (too large) won't fix themselves.
    const permanent = failure.status === 400 || failure.status === 403 || failure.status === 413;
    throw new SendError(failure.message, permanent);
  }
}
