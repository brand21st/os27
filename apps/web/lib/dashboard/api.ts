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

/* ---------- Sign-in sessions ----------
 * After sign-in the API records a session (POST /sessions) and every request names it in
 * X-Session-Id. Signing out ends it; if the API says it has ended (signed out elsewhere or
 * revoked from another device), this device signs out too. The id is kept in localStorage so
 * all tabs share one session.
 */

const SESSION_KEY = "engage:session";

interface StoredSession {
  userId: string;
  id: string;
}

/** The user id (`sub`) inside an InsForge access token. */
function tokenUserId(token: string): string | null {
  try {
    const part = token.split(".")[1] ?? "";
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const sub = (JSON.parse(json) as { sub?: unknown }).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

function readSession(userId: string): string | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as StoredSession | null;
    return s && s.userId === userId ? s.id : null;
  } catch {
    return null;
  }
}

export function clearStoredSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage unavailable (private mode): nothing to clear.
  }
}

let starting: Promise<string | null> | null = null;

/**
 * This device's session id for the signed-in user, recording a new session if there is none.
 * Returns null if the API couldn't record one; requests then go without the header.
 */
async function ensureSession(token: string): Promise<string | null> {
  const userId = tokenUserId(token);
  if (!userId) return null;
  const existing = readSession(userId);
  if (existing) return existing;
  starting ??= (async () => {
    try {
      const res = await send("/sessions", { method: "POST", org: null }, token, null);
      if (res.status === 401) {
        const body = (await res.json().catch(() => ({}))) as ErrorEnvelope;
        if (body.error?.code === "SESSION_ENDED") await sessionEnded();
        return null;
      }
      if (!res.ok) return null;
      const { id } = (await res.json()) as { id: string };
      localStorage.setItem(SESSION_KEY, JSON.stringify({ userId, id } satisfies StoredSession));
      return id;
    } catch {
      return null;
    } finally {
      starting = null;
    }
  })();
  return starting;
}

/** Records this device's session right after sign-in. */
export async function startSession(): Promise<void> {
  const token = await accessToken();
  if (token) await ensureSession(token);
}

/** Ends this device's session on the API (sign out). Never throws. */
export async function endSession(): Promise<void> {
  try {
    const token = await accessToken();
    const userId = token ? tokenUserId(token) : null;
    const id = userId ? readSession(userId) : null;
    if (token && id) {
      await send("/sessions/current", { method: "DELETE", org: null }, token, id).catch(() => {});
    }
  } finally {
    clearStoredSession();
  }
}

let signingOut = false;

/** The API ended this session: sign out here too and go to the login page. */
async function sessionEnded(): Promise<never> {
  clearStoredSession();
  if (!signingOut && typeof window !== "undefined") {
    signingOut = true;
    await getInsforge()
      .auth.signOut()
      .catch(() => {});
    const here = `${window.location.pathname}${window.location.search}`;
    // A full page load on purpose: it drops every cached query and in-memory token.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?ended=1&next=${encodeURIComponent(here)}`);
  }
  throw new ApiError(
    "unauthenticated",
    "You were signed out. Sign in again.",
    401,
    "SESSION_ENDED",
  );
}

async function send(
  path: string,
  init: ApiFetchInit,
  token: string | null,
  sessionId: string | null,
): Promise<Response> {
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
        ...(sessionId ? { "X-Session-Id": sessionId } : {}),
        ...rest.headers,
      },
    });
  } catch {
    throw new ApiError("unreachable", `Can't reach the Engage OS API at ${API_BASE_URL}.`);
  }
}

export async function apiFetch<T>(path: string, init: ApiFetchInit = {}): Promise<T> {
  const token = await accessToken();
  const sessionId = token ? await ensureSession(token) : null;
  let res = await send(path, init, token, sessionId);

  if (res.status === 401 && insforgeConfigured) {
    const body = (await res
      .clone()
      .json()
      .catch(() => ({}))) as ErrorEnvelope;
    if (body.error?.code === "SESSION_ENDED") await sessionEnded();
    // Access tokens last 15 minutes: refresh once and retry.
    if (body.error?.code === "SESSION_EXPIRED") {
      const { data } = await getInsforge().auth.refreshSession();
      if (data) res = await send(path, init, await accessToken(), sessionId);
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
  // 204 No Content (deletes) has no body to parse.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Don't retry errors that will not change on their own. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.kind !== "server") return false;
  return failureCount < 2;
}
