import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type DatabaseHandle, withTenant } from "@engage/database";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AuthUser } from "../auth/auth.types.js";
import { CurrentUser, Public } from "../auth/decorators.js";
import { ENV, type Env } from "../config/env.js";
import { DATABASE } from "../database/database.tokens.js";

const Endpoint = z
  .url({ protocol: /^https$/, error: "Not a push subscription endpoint." })
  .max(1000);
const Key = (min: number, max: number) =>
  z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${min},${max}}={0,2}$`), "Not a push key.");

export const SubscribeBody = z.object({
  organizationId: z.uuid(),
  /** `PushSubscription.toJSON()` from the browser. */
  subscription: z.object({
    endpoint: Endpoint,
    keys: z.object({ p256dh: Key(40, 200), auth: Key(10, 100) }),
  }),
});
export type SubscribeBody = z.infer<typeof SubscribeBody>;

export const UnsubscribeBody = z.object({
  /** Omit to turn notifications off for every organization in this browser. */
  organizationId: z.uuid().optional(),
  endpoint: Endpoint,
});
export type UnsubscribeBody = z.infer<typeof UnsubscribeBody>;

export const PushStatusBody = z.object({ endpoint: Endpoint });
export type PushStatusBody = z.infer<typeof PushStatusBody>;

/**
 * Browser push for customers. A customer turns notifications on per organization on their
 * My rewards page; the subscription is their opt-in and they can turn it off at any time.
 * Endpoints travel in request bodies, never in URLs.
 */
@ApiTags("push")
@ApiBearerAuth()
@Controller()
export class PushController {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get("public/push/config")
  @Public()
  @ApiOperation({
    summary: "Whether web push is set up, and the VAPID public key to subscribe with.",
  })
  config() {
    const publicKey = this.env.VAPID_PUBLIC_KEY ?? null;
    return { available: publicKey !== null, publicKey };
  }

  @Post("me/push/subscriptions")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Turn on notifications from one organization in this browser." })
  async subscribe(
    @CurrentUser() user: AuthUser,
    @Body({ schema: SubscribeBody }) body: SubscribeBody,
  ) {
    await withTenant(this.database.db, { userId: user.id }, (tx) =>
      tx.execute(sql`select public.engage_push_subscribe(${body.organizationId}::uuid,
        ${body.subscription.endpoint}, ${body.subscription.keys.p256dh},
        ${body.subscription.keys.auth}, null)`),
    );
    return { subscribed: true };
  }

  @Post("me/push/subscriptions/remove")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Turn off notifications in this browser (one organization or all)." })
  async unsubscribe(
    @CurrentUser() user: AuthUser,
    @Body({ schema: UnsubscribeBody }) body: UnsubscribeBody,
  ) {
    const removed = await withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<{ n: number }>(
        sql`select public.engage_push_unsubscribe(${body.organizationId ?? null}::uuid,
          ${body.endpoint}) as n`,
      );
      return r.rows[0]?.n ?? 0;
    });
    return { removed };
  }

  @Post("me/push/status")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Organizations this browser gets notifications from." })
  async status(
    @CurrentUser() user: AuthUser,
    @Body({ schema: PushStatusBody }) body: PushStatusBody,
  ) {
    const organizationIds = await withTenant(this.database.db, { userId: user.id }, async (tx) => {
      const r = await tx.execute<{ organization_id: string }>(
        sql`select organization_id from public.engage_my_push_subscriptions(${body.endpoint})`,
      );
      return r.rows.map((row) => row.organization_id);
    });
    return { organizationIds };
  }
}
