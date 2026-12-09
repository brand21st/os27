import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { FastifyReply, FastifyRequest } from "fastify";
import { ENV, type Env } from "../config/env.js";
import { AccessService } from "./access.service.js";
import {
  API_KEY_PREFIX,
  API_KEY_SCOPES,
  ApiKeyAuthenticator,
  ApiKeyRateLimiter,
  type ApiScope,
  SCOPE_PERMISSIONS,
} from "./api-keys.js";
import type { TenantAccess } from "./auth.types.js";
import { IS_PUBLIC, ORG_SCOPED, REQUIRED_PERMISSIONS } from "./decorators.js";
import { SESSION_HEADER, SessionsService } from "./sessions.service.js";
import { TokenVerifier } from "./token-verifier.js";

export const ORGANIZATION_HEADER = "x-organization-id";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Global guard. Every route needs a valid InsForge access token unless it is `@Public()`.
 * `@OrgScoped()` and `@RequirePermissions()` routes also resolve the caller's access to the
 * organization in `X-Organization-Id`. Row-level security in Postgres enforces the same
 * rules again, so a missed check here still cannot leak another tenant's data.
 *
 * `Authorization: Bearer eos_live_…` is an API key instead: it acts as its creator in the
 * key's organisation, with the creator's permissions narrowed to the key's scopes.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly limiter: ApiKeyRateLimiter;

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenVerifier,
    private readonly access: AccessService,
    private readonly apiKeys: ApiKeyAuthenticator,
    private readonly sessions: SessionsService,
    @Inject(ENV) env: Env,
  ) {
    this.limiter = new ApiKeyRateLimiter(env.API_KEY_RATE_LIMIT_PER_MINUTE);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const token = bearerToken(request);
    const permissions = this.reflector.getAllAndMerge<string[]>(REQUIRED_PERMISSIONS, targets);
    const orgScoped =
      this.reflector.getAllAndOverride<boolean>(ORG_SCOPED, targets) || permissions.length > 0;

    if (token.startsWith(API_KEY_PREFIX)) {
      const routeScopes = this.reflector.getAllAndMerge<ApiScope[]>(API_KEY_SCOPES, targets);
      await this.viaApiKey(context, token, orgScoped, permissions, routeScopes);
      return true;
    }

    request.user = await this.tokens.verify(token);
    const sessionHeader = request.headers[SESSION_HEADER];
    request.sessionId = await this.sessions.check(
      request.user,
      Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader,
    );
    if (!orgScoped) return true;

    const header = request.headers[ORGANIZATION_HEADER];
    const organizationId = Array.isArray(header) ? header[0] : header;
    if (!organizationId) {
      throw new BadRequestException("Choose an organization first.", {
        errorCode: "ORGANIZATION_REQUIRED",
      });
    }
    // Unknown, malformed and inaccessible organizations all look the same.
    const tenant = UUID.test(organizationId)
      ? await this.access.load(request.user.id, organizationId.toLowerCase())
      : null;
    if (!tenant) throw new NotFoundException("Organization not found.");
    request.tenant = tenant;

    const missing = permissions.filter((p) => !tenant.permissions.has(p));
    if (missing.length > 0) {
      throw new ForbiddenException("You don't have permission to do that in this organization.", {
        errorCode: "FORBIDDEN",
      });
    }
    return true;
  }

  private async viaApiKey(
    context: ExecutionContext,
    secret: string,
    orgScoped: boolean,
    permissions: string[],
    routeScopes: ApiScope[],
  ) {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const key = await this.apiKeys.resolve(secret);
    if (!key) {
      throw new UnauthorizedException("This API key isn't valid. It may be revoked or expired.", {
        errorCode: "INVALID_API_KEY",
      });
    }
    const wait = this.limiter.take(key.id);
    if (wait > 0) {
      void context.switchToHttp().getResponse<FastifyReply>().header("retry-after", String(wait));
      throw new HttpException(
        {
          message: "This API key is sending too many requests. Slow down.",
          errorCode: "RATE_LIMITED",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    request.user = { id: key.userId, email: null };
    request.apiKey = { id: key.id, prefix: key.prefix, scopes: key.scopes };
    (request.raw as { engageApiKey?: string }).engageApiKey = key.prefix;

    const notAllowed = () =>
      new ForbiddenException("API keys can't use this route, or this key lacks the scope.", {
        errorCode: "API_KEY_NOT_ALLOWED",
      });
    if (!orgScoped) throw notAllowed();
    if (permissions.length === 0 && !routeScopes.some((s) => key.scopes.includes(s))) {
      throw notAllowed();
    }

    // A key belongs to one organisation; naming another one looks like any unknown org.
    const header = request.headers[ORGANIZATION_HEADER];
    const named = Array.isArray(header) ? header[0] : header;
    if (named && named.toLowerCase() !== key.organizationId) {
      throw new NotFoundException("Organization not found.");
    }
    const access = await this.access.load(key.userId, key.organizationId);
    if (!access) throw new UnauthorizedException("This API key isn't valid.");

    const allowed = new Set(key.scopes.flatMap((s) => SCOPE_PERMISSIONS[s] ?? []));
    const tenant: TenantAccess = {
      organizationId: key.organizationId,
      orgRole: access.orgRole,
      permissions: new Set([...access.permissions].filter((p) => allowed.has(p))),
      // Business roles would widen what a key can reach beyond its scopes.
      businessRoles: new Map(),
    };
    request.tenant = tenant;
    if (permissions.some((p) => !tenant.permissions.has(p))) throw notAllowed();
  }
}

function bearerToken(request: FastifyRequest): string {
  const header = request.headers.authorization;
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  if (!match?.[1]) throw new UnauthorizedException("Sign in to continue.");
  return match[1];
}
