export type BusinessRole = "business_owner" | "business_staff";

/** The signed-in InsForge user, taken from a verified access token. */
export interface AuthUser {
  id: string;
  email: string | null;
  /** When the access token was issued (seconds since epoch); absent for API keys. */
  issuedAt?: number;
}

/** What the current user may do in the organization named by `X-Organization-Id`. */
export interface TenantAccess {
  organizationId: string;
  /** Organization-wide role, or null for users who only belong to a business. */
  orgRole: string | null;
  /** Organization-wide permissions from `role_permissions`. */
  permissions: ReadonlySet<string>;
  /** Business-scoped roles, keyed by business id. */
  businessRoles: ReadonlyMap<string, BusinessRole>;
}

/** Request details recorded in audit logs and events. */
export interface RequestMeta {
  requestId: string;
  ip: string | null;
  /** Prefix of the API key that made the request, when one did. */
  apiKeyPrefix?: string | null;
}

/** The API key a request was made with. The key acts as `createdBy`, limited to `scopes`. */
export interface ApiKeyAccess {
  id: string;
  prefix: string;
  scopes: readonly string[];
}

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
    tenant?: TenantAccess;
    apiKey?: ApiKeyAccess;
    /** The live sign-in session named by `X-Session-Id`, when the client sent one. */
    sessionId?: string;
  }
}

export function hasPermission(access: TenantAccess, permission: string): boolean {
  return access.permissions.has(permission);
}

/** True when the user has the org permission, or one of the given roles on the business. */
export function canOnBusiness(
  access: TenantAccess,
  businessId: string,
  permission: string,
  businessRoles: readonly BusinessRole[] = ["business_owner"],
): boolean {
  if (access.permissions.has(permission)) return true;
  const role = access.businessRoles.get(businessId);
  return role !== undefined && businessRoles.includes(role);
}
