import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { FastifyRequest } from "fastify";
import { AccessService } from "./access.service.js";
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
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenVerifier,
    private readonly access: AccessService,
    private readonly sessions: SessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    request.user = await this.tokens.verify(bearerToken(request));
    const sessionHeader = request.headers[SESSION_HEADER];
    request.sessionId = await this.sessions.check(
      request.user,
      Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader,
    );

    const permissions = this.reflector.getAllAndMerge<string[]>(REQUIRED_PERMISSIONS, targets);
    const orgScoped =
      this.reflector.getAllAndOverride<boolean>(ORG_SCOPED, targets) || permissions.length > 0;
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
}

function bearerToken(request: FastifyRequest): string {
  const header = request.headers.authorization;
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  if (!match?.[1]) throw new UnauthorizedException("Sign in to continue.");
  return match[1];
}
