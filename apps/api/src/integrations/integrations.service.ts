import { randomUUID } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  apiKeys,
  type ApiScope,
  type DatabaseHandle,
  type Transaction,
  type WebhookEventName,
  webhookDeliveries,
  webhookEndpoints,
  withTenant,
} from "@engage/database";
import { and, eq, isNull, sql } from "drizzle-orm";
import { generateApiKey, randomToken } from "../auth/api-keys.js";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { DATABASE } from "../database/database.tokens.js";
import {
  type ApiKeyBody,
  UNAVAILABLE_WEBHOOK_EVENTS,
  type WebhookBody,
  type WebhookPatchBody,
} from "./integrations.schemas.js";

const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());

/** `ApiKey` in apps/web/lib/dashboard/contracts.ts. */
export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  createdAt: string;
  createdBy: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

type DeliveryStatus = "pending" | "succeeded" | "failed" | "not_sent";

/** `WebhookDelivery` in apps/web/lib/dashboard/contracts.ts. */
export interface WebhookDeliveryView {
  id: string;
  endpointId: string;
  event: string;
  at: string;
  status: DeliveryStatus;
  responseCode: number | null;
  durationMs: number | null;
  attempt: number;
  payload: string;
  error: string | null;
}

/** `WebhookEndpoint` in apps/web/lib/dashboard/contracts.ts. */
export interface WebhookEndpointView {
  id: string;
  url: string;
  description: string | null;
  events: WebhookEventName[];
  status: "active" | "disabled";
  autoDisabled: boolean;
  secretPrefix: string;
  createdAt: string;
  secretRotatedAt: string | null;
  lastDelivery: { at: string; status: DeliveryStatus; responseCode: number | null } | null;
  failureStreak: number;
}

const notAvailable = (events: string[]) =>
  new UnprocessableEntityException(
    `Webhooks for ${events.join(" and ")} aren't available yet: nothing sends that event.`,
    { errorCode: "EVENT_NOT_AVAILABLE" },
  );

const newSecret = () => {
  const secret = `whsec_${randomToken(32)}`;
  return { secret, secretPrefix: secret.slice(0, 10) };
};

const DAY_MS = 86_400_000;

@Injectable()
export class IntegrationsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /* ---------- API keys ---------- */

  async listKeys(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.keyViews(tx, tenant, null) }));
  }

  async createKey(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: ApiKeyBody) {
    return this.tx(user, tenant, async (tx) => {
      const { secret, prefix, hash } = generateApiKey();
      const expiresAt =
        body.expiresInDays === "never"
          ? null
          : new Date(Date.now() + Number(body.expiresInDays) * DAY_MS);
      const [row] = await tx
        .insert(apiKeys)
        .values({
          organizationId: tenant.organizationId,
          name: body.name,
          prefix,
          keyHash: hash,
          scopes: body.scopes,
          createdBy: user.id,
          expiresAt,
        })
        .returning({ id: apiKeys.id });
      const id = row!.id;
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "api_key.created",
        targetType: "api_key",
        targetId: id,
        eventMetadata: { prefix, scopes: body.scopes, expiresInDays: body.expiresInDays },
        auditMetadata: { name: body.name },
      });
      const [key] = await this.keyViews(tx, tenant, id);
      return { key: key!, secret };
    });
  }

  /** Revoking is final and safe to repeat. */
  async revokeKey(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const [current] = await this.keyViews(tx, tenant, id);
      if (!current)
        throw new NotFoundException("API key not found.", { errorCode: "API_KEY_NOT_FOUND" });
      if (current.revokedAt) return current;
      await tx
        .update(apiKeys)
        .set({ revokedAt: sql`now()`, revokedBy: user.id })
        .where(
          and(
            eq(apiKeys.organizationId, tenant.organizationId),
            eq(apiKeys.id, id),
            isNull(apiKeys.revokedAt),
          ),
        );
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "api_key.revoked",
        targetType: "api_key",
        targetId: id,
        eventMetadata: { prefix: current.prefix },
        auditMetadata: { name: current.name },
      });
      const [key] = await this.keyViews(tx, tenant, id);
      return key!;
    });
  }

  /* ---------- Webhook endpoints ---------- */

  async listWebhooks(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({
      items: await this.endpointViews(tx, tenant, null),
    }));
  }

  async getWebhook(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, (tx) => this.endpoint(tx, tenant, id));
  }

  async createWebhook(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, body: WebhookBody) {
    this.checkEvents(body.events);
    return this.tx(user, tenant, async (tx) => {
      const { secret, secretPrefix } = newSecret();
      const [row] = await tx
        .insert(webhookEndpoints)
        .values({
          organizationId: tenant.organizationId,
          url: body.url,
          description: body.description || null,
          events: body.events as WebhookEventName[],
          secret,
          secretPrefix,
          createdBy: user.id,
        })
        .returning({ id: webhookEndpoints.id });
      const id = row!.id;
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "webhook.created",
        targetType: "webhook_endpoint",
        targetId: id,
        eventMetadata: { events: body.events },
        auditMetadata: { url: body.url },
      });
      return { endpoint: await this.endpoint(tx, tenant, id), secret };
    });
  }

  async updateWebhook(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    body: WebhookPatchBody,
  ) {
    if ("url" in body) this.checkEvents(body.events);
    return this.tx(user, tenant, async (tx) => {
      const current = await this.endpoint(tx, tenant, id, true);
      let type = "webhook.updated";
      if ("url" in body) {
        await tx
          .update(webhookEndpoints)
          .set({
            url: body.url,
            description: body.description || null,
            events: body.events as WebhookEventName[],
          })
          .where(this.where(tenant, id));
      } else {
        if (body.status === current.status) return current;
        // Turning an endpoint back on starts a fresh failure count.
        await tx
          .update(webhookEndpoints)
          .set(
            body.status === "active"
              ? { status: "active", autoDisabled: false, failureStreak: 0 }
              : { status: "disabled", autoDisabled: false },
          )
          .where(this.where(tenant, id));
        type = body.status === "active" ? "webhook.enabled" : "webhook.disabled";
      }
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type,
        targetType: "webhook_endpoint",
        targetId: id,
        eventMetadata: "url" in body ? { events: body.events } : { status: body.status },
        auditMetadata: { url: "url" in body ? body.url : current.url },
      });
      return this.endpoint(tx, tenant, id);
    });
  }

  async rotateSecret(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.endpoint(tx, tenant, id, true);
      const { secret, secretPrefix } = newSecret();
      await tx
        .update(webhookEndpoints)
        .set({ secret, secretPrefix, secretRotatedAt: sql`now()` })
        .where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "webhook.secret_rotated",
        targetType: "webhook_endpoint",
        targetId: id,
        auditMetadata: { url: current.url },
      });
      return { endpoint: await this.endpoint(tx, tenant, id), secret };
    });
  }

  async deleteWebhook(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, id: string) {
    return this.tx(user, tenant, async (tx) => {
      const current = await this.endpoint(tx, tenant, id, true);
      await tx.delete(webhookEndpoints).where(this.where(tenant, id));
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "webhook.deleted",
        targetType: "webhook_endpoint",
        targetId: id,
        auditMetadata: { url: current.url },
      });
      return current;
    });
  }

  /** Queues a test delivery. The worker sends it once, signed like a real one. */
  async sendTest(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    id: string,
    event: string,
  ) {
    if (UNAVAILABLE_WEBHOOK_EVENTS.has(event)) throw notAvailable([event]);
    return this.tx(user, tenant, async (tx) => {
      const current = await this.endpoint(tx, tenant, id, true);
      if (current.status !== "active") {
        throw new ConflictException("Turn the endpoint on before sending a test.", {
          errorCode: "WEBHOOK_DISABLED",
        });
      }
      const deliveryId = randomUUID();
      const payload = JSON.stringify({
        id: deliveryId,
        type: event,
        createdAt: new Date().toISOString(),
        organizationId: tenant.organizationId,
        test: true,
        data: {},
      });
      await tx.insert(webhookDeliveries).values({
        id: deliveryId,
        organizationId: tenant.organizationId,
        endpointId: id,
        event,
        test: true,
        payload,
      });
      await recordChange(tx, user, meta, {
        organizationId: tenant.organizationId,
        type: "webhook.test_sent",
        targetType: "webhook_endpoint",
        targetId: id,
        eventMetadata: { event },
        auditMetadata: { url: current.url },
      });
      const [delivery] = await this.deliveryViews(tx, tenant, id, deliveryId);
      return delivery!;
    });
  }

  /** The 50 most recent deliveries to an endpoint. */
  async deliveries(user: AuthUser, tenant: TenantAccess, id: string) {
    return this.tx(user, tenant, async (tx) => {
      await this.endpoint(tx, tenant, id);
      return { items: await this.deliveryViews(tx, tenant, id, null) };
    });
  }

  /* ---------- Helpers ---------- */

  private checkEvents(events: string[]) {
    const unavailable = events.filter((e) => UNAVAILABLE_WEBHOOK_EVENTS.has(e));
    if (unavailable.length > 0) throw notAvailable(unavailable);
  }

  private where(tenant: TenantAccess, id: string) {
    return and(
      eq(webhookEndpoints.organizationId, tenant.organizationId),
      eq(webhookEndpoints.id, id),
    );
  }

  private async keyViews(tx: Transaction, tenant: TenantAccess, id: string | null) {
    const { rows } = await tx.execute<{
      id: string;
      name: string;
      prefix: string;
      scopes: ApiScope[];
      created_at: string;
      created_by: string;
      last_used_at: string | null;
      expires_at: string | null;
      revoked_at: string | null;
    }>(sql`
      select k.id, k.name, k.prefix, k.scopes, k.created_at, k.last_used_at, k.expires_at,
             k.revoked_at, public.engage_staff_label(k.organization_id, k.created_by) as created_by
      from public.api_keys k
      where k.organization_id = ${tenant.organizationId}::uuid
        and (${id}::uuid is null or k.id = ${id}::uuid)
      order by k.created_at desc
      limit 200
    `);
    return rows.map((r): ApiKeyView => ({
      id: r.id,
      name: r.name,
      prefix: r.prefix,
      scopes: r.scopes,
      createdAt: iso(r.created_at)!,
      createdBy: r.created_by,
      lastUsedAt: iso(r.last_used_at),
      expiresAt: iso(r.expires_at),
      revokedAt: iso(r.revoked_at),
    }));
  }

  /** One endpoint, optionally locked for a change; 404 when it isn't there. */
  private async endpoint(
    tx: Transaction,
    tenant: TenantAccess,
    id: string,
    lock = false,
  ): Promise<WebhookEndpointView> {
    if (lock) {
      await tx
        .select({ id: webhookEndpoints.id })
        .from(webhookEndpoints)
        .where(this.where(tenant, id))
        .for("update");
    }
    const [view] = await this.endpointViews(tx, tenant, id);
    if (!view) {
      throw new NotFoundException("Webhook endpoint not found.", {
        errorCode: "WEBHOOK_NOT_FOUND",
      });
    }
    return view;
  }

  private async endpointViews(tx: Transaction, tenant: TenantAccess, id: string | null) {
    const { rows } = await tx.execute<{
      id: string;
      url: string;
      description: string | null;
      events: WebhookEventName[];
      status: "active" | "disabled";
      auto_disabled: boolean;
      secret_prefix: string;
      created_at: string;
      secret_rotated_at: string | null;
      failure_streak: number;
      last_at: string | null;
      last_status: DeliveryStatus | null;
      last_code: number | null;
    }>(sql`
      select e.id, e.url, e.description, e.events, e.status, e.auto_disabled, e.secret_prefix,
             e.created_at, e.secret_rotated_at, e.failure_streak,
             d.completed_at as last_at, d.status as last_status, d.response_code as last_code
      from public.webhook_endpoints e
      left join lateral (
        select d.completed_at, d.status, d.response_code
        from public.webhook_deliveries d
        where d.endpoint_id = e.id and d.status <> 'pending'
        order by d.completed_at desc
        limit 1
      ) d on true
      where e.organization_id = ${tenant.organizationId}::uuid
        and (${id}::uuid is null or e.id = ${id}::uuid)
      order by e.created_at
    `);
    return rows.map((r): WebhookEndpointView => ({
      id: r.id,
      url: r.url,
      description: r.description,
      events: r.events,
      status: r.status,
      autoDisabled: r.auto_disabled,
      secretPrefix: r.secret_prefix,
      createdAt: iso(r.created_at)!,
      secretRotatedAt: iso(r.secret_rotated_at),
      lastDelivery:
        r.last_at && r.last_status
          ? { at: iso(r.last_at)!, status: r.last_status, responseCode: r.last_code }
          : null,
      failureStreak: r.failure_streak,
    }));
  }

  private async deliveryViews(
    tx: Transaction,
    tenant: TenantAccess,
    endpointId: string,
    id: string | null,
  ) {
    const { rows } = await tx.execute<{
      id: string;
      event: string;
      at: string;
      status: DeliveryStatus;
      response_code: number | null;
      duration_ms: number | null;
      attempt: number;
      payload: string;
      error: string | null;
    }>(sql`
      select d.id, d.event, coalesce(d.completed_at, d.created_at) as at, d.status,
             d.response_code, d.duration_ms, d.attempt, d.payload, d.error
      from public.webhook_deliveries d
      where d.organization_id = ${tenant.organizationId}::uuid
        and d.endpoint_id = ${endpointId}::uuid
        and (${id}::uuid is null or d.id = ${id}::uuid)
      order by d.created_at desc
      limit 50
    `);
    return rows.map((r): WebhookDeliveryView => ({
      id: r.id,
      endpointId,
      event: r.event,
      at: iso(r.at)!,
      status: r.status,
      responseCode: r.response_code,
      durationMs: r.duration_ms,
      attempt: r.attempt,
      payload: r.payload,
      error: r.error,
    }));
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}
