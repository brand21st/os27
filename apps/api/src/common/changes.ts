import { randomUUID } from "node:crypto";
import { auditLogs, domainEvents, outbox, type Transaction } from "@engage/database";
import type { AuthUser, RequestMeta } from "../auth/auth.types.js";

export interface Change {
  organizationId: string;
  /** Domain event type, e.g. `business.created`. Also used as the audit action. */
  type: string;
  targetType: string;
  targetId: string;
  /** Recorded in the audit log only (may contain personal data such as an email). */
  auditMetadata?: Record<string, unknown>;
  /** Published with the event. Keep personal data out. */
  eventMetadata?: Record<string, unknown>;
}

/**
 * Records a state change in the same transaction as the change itself: an audit log row,
 * a domain event and an outbox message for the worker (M6) to publish. Either all of it
 * commits with the change or none of it does.
 */
export async function recordChange(
  tx: Transaction,
  user: AuthUser,
  meta: RequestMeta,
  change: Change,
): Promise<void> {
  const eventId = randomUUID();
  const eventMetadata = {
    targetType: change.targetType,
    targetId: change.targetId,
    actorUserId: user.id,
    ...change.eventMetadata,
  };
  await tx.insert(auditLogs).values({
    organizationId: change.organizationId,
    actorUserId: user.id,
    action: change.type,
    targetType: change.targetType,
    targetId: change.targetId,
    metadata: {
      ...change.eventMetadata,
      ...change.auditMetadata,
      ...(meta.apiKeyPrefix ? { apiKey: meta.apiKeyPrefix } : {}),
    },
    requestId: meta.requestId,
    ipAddress: meta.ip,
  });
  // No RETURNING: business members may write events they are not allowed to read.
  await tx.insert(domainEvents).values({
    id: eventId,
    organizationId: change.organizationId,
    type: change.type,
    source: "api",
    metadata: eventMetadata,
    correlationId: meta.requestId,
    idempotencyKey: `${change.type}:${change.targetId}:${eventId}`,
  });
  await tx.insert(outbox).values({
    eventId,
    organizationId: change.organizationId,
    topic: change.type,
    payload: {
      id: eventId,
      type: change.type,
      organizationId: change.organizationId,
      occurredAt: new Date().toISOString(),
      metadata: eventMetadata,
    },
  });
}
