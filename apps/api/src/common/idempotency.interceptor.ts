import { createHash } from "node:crypto";
import {
  type CallHandler,
  ConflictException,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
  UnprocessableEntityException,
} from "@nestjs/common";
import { HTTP_CODE_METADATA } from "@nestjs/common/constants.js";
import { Reflector } from "@nestjs/core";
import { type DatabaseHandle, idempotencyKeys, withTenant } from "@engage/database";
import { and, eq, lt } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { from, type Observable, of } from "rxjs";
import { catchError, mergeMap } from "rxjs/operators";
import { DATABASE } from "../database/database.tokens.js";

export const IDEMPOTENCY_HEADER = "idempotency-key";
const KEY_FORMAT = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * Makes POST requests safe to retry. When a request carries `Idempotency-Key`, the first
 * successful response is stored for 24 hours (per user, route and key) and replayed for
 * any retry with the same body. Reusing a key with a different body is rejected, and a
 * retry that arrives while the first attempt is still running gets 409.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const reply = context.switchToHttp().getResponse<FastifyReply>();
    const header = request.headers[IDEMPOTENCY_HEADER];
    const key = Array.isArray(header) ? header[0] : header;
    if (request.method !== "POST" || !key || !request.user) return next.handle();
    if (!KEY_FORMAT.test(key)) {
      throw new UnprocessableEntityException(
        "Idempotency-Key must be 8–128 letters, digits or . _ : -",
        { errorCode: "VALIDATION_FAILED" },
      );
    }

    const userId = request.user.id;
    const organizationId = request.tenant?.organizationId ?? null;
    const scope = `${request.method} ${request.routeOptions.url ?? request.url}`;
    const requestHash = createHash("sha256")
      // The concrete URL, not just the route pattern: the same key on /campaigns/A/publish and
      // /campaigns/B/publish is a different request, not a replay.
      .update(`${organizationId ?? "-"}\n${request.url}\n${JSON.stringify(request.body ?? null)}`)
      .digest("hex");
    const where = and(
      eq(idempotencyKeys.userId, userId),
      eq(idempotencyKeys.scope, scope),
      eq(idempotencyKeys.key, key),
    );
    // Nest applies the route's status code after interceptors run, so read it from metadata.
    const successStatus =
      this.reflector.get<number | undefined>(HTTP_CODE_METADATA, context.getHandler()) ?? 201;
    const db = this.database.db;
    const tenant = { userId, organizationId };

    const claim = withTenant(db, tenant, async (tx) => {
      await tx.delete(idempotencyKeys).where(and(where, lt(idempotencyKeys.expiresAt, new Date())));
      const inserted = await tx
        .insert(idempotencyKeys)
        .values({ userId, scope, key, organizationId, requestHash })
        .onConflictDoNothing()
        .returning({ key: idempotencyKeys.key });
      if (inserted.length > 0) return null;
      const [existing] = await tx.select().from(idempotencyKeys).where(where);
      return existing ?? null;
    });

    return from(claim).pipe(
      mergeMap((existing) => {
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw new UnprocessableEntityException(
              "This Idempotency-Key was already used for a different request.",
              { errorCode: "IDEMPOTENCY_KEY_REUSED" },
            );
          }
          if (existing.status !== "completed") {
            throw new ConflictException("The original request is still being processed.", {
              errorCode: "IDEMPOTENCY_IN_PROGRESS",
            });
          }
          void reply.status(existing.responseStatus ?? 200).header("idempotent-replayed", "true");
          return of(existing.responseBody);
        }
        return next.handle().pipe(
          mergeMap(async (body) => {
            await withTenant(db, tenant, (tx) =>
              tx
                .update(idempotencyKeys)
                .set({
                  status: "completed",
                  responseStatus: successStatus,
                  responseBody: (body ?? null) as Record<string, unknown> | null,
                })
                .where(where),
            );
            return body;
          }),
          catchError(async (error: unknown) => {
            // Failed requests may be retried with the same key.
            await withTenant(db, tenant, (tx) => tx.delete(idempotencyKeys).where(where)).catch(
              () => undefined,
            );
            throw error;
          }),
        );
      }),
    );
  }
}
