/**
 * Browser client for the Engage OS NestJS API (`/api/v1`).
 *
 * The dashboard never talks to the database or to InsForge directly for business data:
 * every read and write goes through these endpoints, which enforce auth, tenancy and
 * permissions on the server.
 */

import { accessToken, getInsforge, insforgeConfigured } from "@/lib/insforge";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1"
).replace(/\/$/, "");

export type ApiErrorKind =
  | "unreachable" // network error, API not running or CORS blocked
  | "not-implemented" // 404/405/501 on a contract the API does not serve yet
  | "unauthenticated"
  | "forbidden"
  | "validation"
  | "server";

export class ApiError extends Error {
  constructor(
    public readonly kind: ApiErrorKind,
    message: string,
    public readonly status?: number,
    public readonly code?: string,
    public readonly requestId?: string,
    /** Structured details from the error envelope (e.g. flow validation issues). */
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface ErrorEnvelope {
  error?: { code?: string; message?: string; requestId?: string; details?: unknown };
}

function kindForStatus(status: number): ApiErrorKind {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404 || status === 405 || status === 501) return "not-implemented";
  if (status === 400 || status === 422) return "validation";
  return "server";
}

/** The organization sent as `X-Organization-Id`; set by the dashboard workspace. */
let currentOrgId: string | null = null;
export function setApiOrganization(id: string | null) {
  currentOrgId = id;
}

export interface ApiFetchInit extends RequestInit {
  query?: Record<string, string | number | undefined>;
  /** Organization header: defaults to the workspace's; `null` sends none (customer routes). */
  org?: string | null;
}

async function send(path: string, init: ApiFetchInit, token: string | null): Promise<Response> {
  const { query, org, ...rest } = init;
  const url = new URL(`${API_BASE_URL}${path}`);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }
  const orgId = org === undefined ? currentOrgId : org;
  try {
    return await fetch(url, {
      ...rest,
      headers: {
        Accept: "application/json",
        ...(rest.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(orgId ? { "X-Organization-Id": orgId } : {}),
        ...rest.headers,
      },
    });
  } catch {
    throw new ApiError("unreachable", `Can't reach the Engage OS API at ${API_BASE_URL}.`);
  }
}

export async function apiFetch<T>(path: string, init: ApiFetchInit = {}): Promise<T> {
  let res = await send(path, init, await accessToken());

  // Access tokens last 15 minutes: refresh once and retry.
  if (res.status === 401 && insforgeConfigured) {
    const body = (await res
      .clone()
      .json()
      .catch(() => ({}))) as ErrorEnvelope;
    if (body.error?.code === "SESSION_EXPIRED") {
      const { data } = await getInsforge().auth.refreshSession();
      if (data) res = await send(path, init, await accessToken());
    }
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ErrorEnvelope;
    throw new ApiError(
      kindForStatus(res.status),
      body.error?.message ?? res.statusText,
      res.status,
      body.error?.code,
      body.error?.requestId ?? res.headers.get("x-request-id") ?? undefined,
      body.error?.details,
    );
  }
  return (await res.json()) as T;
}

/** Don't retry errors that will not change on their own. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.kind !== "server") return false;
  return failureCount < 2;
}
