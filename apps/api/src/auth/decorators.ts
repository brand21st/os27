import {
  createParamDecorator,
  type ExecutionContext,
  InternalServerErrorException,
  SetMetadata,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { AuthUser, RequestMeta, TenantAccess } from "./auth.types.js";

export const IS_PUBLIC = "engage:public";
export const ORG_SCOPED = "engage:org-scoped";
export const REQUIRED_PERMISSIONS = "engage:permissions";

/** The route needs no sign-in (health checks, public pages). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * The route acts on one organization, named by the `X-Organization-Id` header.
 * The caller must belong to it (as an org member or a business member), otherwise 404.
 */
export const OrgScoped = () => SetMetadata(ORG_SCOPED, true);

/** Organization-wide permissions the caller must hold (all of them). Implies `OrgScoped`. */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRED_PERMISSIONS, permissions);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const user = ctx.switchToHttp().getRequest<FastifyRequest>().user;
  if (!user) throw new InternalServerErrorException("CurrentUser used on a public route");
  return user;
});

export const Tenant = createParamDecorator((_: unknown, ctx: ExecutionContext): TenantAccess => {
  const tenant = ctx.switchToHttp().getRequest<FastifyRequest>().tenant;
  if (!tenant) throw new InternalServerErrorException("Tenant used on a route without OrgScoped");
  return tenant;
});

export const Meta = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestMeta => {
  const request = ctx.switchToHttp().getRequest<FastifyRequest>();
  return {
    requestId: String(request.id),
    ip: request.ip ?? null,
    apiKeyPrefix: request.apiKey?.prefix ?? null,
  };
});
