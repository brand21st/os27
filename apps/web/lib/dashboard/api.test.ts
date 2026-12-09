import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The API client reads the access token from the InsForge browser client; fake it.
const auth = vi.hoisted(() => ({
  token: "tok-1" as string | null,
  refreshSession: vi.fn(),
}));
vi.mock("@/lib/insforge", () => ({
  insforgeConfigured: true,
  accessToken: async () => auth.token,
  getInsforge: () => ({ auth: { refreshSession: auth.refreshSession } }),
}));

import { API_BASE_URL, ApiError, apiFetch, setApiOrganization, shouldRetry } from "./api";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  auth.token = "tok-1";
  auth.refreshSession.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  setApiOrganization(null);
});
afterEach(() => vi.unstubAllGlobals());

/** The URL and headers of the nth fetch call. */
function call(n = 0) {
  const [url, init] = fetchMock.mock.calls[n]!;
  return { url: new URL(String(url)), headers: (init?.headers ?? {}) as Record<string, string> };
}

async function failure(p: Promise<unknown>): Promise<ApiError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}

describe("apiFetch request", () => {
  it("calls the versioned API with the bearer token and returns the JSON body", async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await expect(apiFetch("/campaigns")).resolves.toEqual({ ok: true });
    const { url, headers } = call();
    expect(url.href).toBe(`${API_BASE_URL}/campaigns`);
    expect(headers.Authorization).toBe("Bearer tok-1");
    expect(headers.Accept).toBe("application/json");
  });

  it("sends no Authorization header when signed out", async () => {
    auth.token = null;
    fetchMock.mockImplementation(async () => json(200, {}));
    await apiFetch("/campaigns");
    expect(call().headers.Authorization).toBeUndefined();
  });

  it("drops empty and undefined query values", async () => {
    fetchMock.mockImplementation(async () => json(200, {}));
    await apiFetch("/customers", { query: { q: "", page: 2, tier: undefined, sort: "recent" } });
    const { url } = call();
    expect([...url.searchParams]).toEqual([
      ["page", "2"],
      ["sort", "recent"],
    ]);
  });

  it("sets Content-Type only when there is a body", async () => {
    fetchMock.mockImplementation(async () => json(200, {}));
    await apiFetch("/a");
    await apiFetch("/b", { method: "POST", body: JSON.stringify({ x: 1 }) });
    expect(call(0).headers["Content-Type"]).toBeUndefined();
    expect(call(1).headers["Content-Type"]).toBe("application/json");
  });

  it("sends the workspace organization unless the call opts out", async () => {
    fetchMock.mockImplementation(async () => json(200, {}));
    setApiOrganization("org-1");
    await apiFetch("/campaigns");
    await apiFetch("/play/me", { org: null });
    await apiFetch("/campaigns", { org: "org-2" });
    expect(call(0).headers["X-Organization-Id"]).toBe("org-1");
    expect(call(1).headers["X-Organization-Id"]).toBeUndefined();
    expect(call(2).headers["X-Organization-Id"]).toBe("org-2");
  });

  it("lets the caller's headers win, e.g. an Idempotency-Key", async () => {
    fetchMock.mockImplementation(async () => json(200, {}));
    await apiFetch("/redemptions", { method: "POST", headers: { "Idempotency-Key": "k-1" } });
    expect(call().headers["Idempotency-Key"]).toBe("k-1");
  });

  it("resolves 204 No Content without parsing a body", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(apiFetch("/members/u-1", { method: "DELETE" })).resolves.toBeUndefined();
  });
});

describe("apiFetch errors", () => {
  it.each([
    [401, "unauthenticated"],
    [403, "forbidden"],
    [404, "not-implemented"],
    [405, "not-implemented"],
    [501, "not-implemented"],
    [400, "validation"],
    [422, "validation"],
    [409, "server"],
    [500, "server"],
    [503, "server"],
  ] as const)("maps HTTP %i to %s", async (status, kind) => {
    fetchMock.mockResolvedValue(json(status, {}));
    const e = await failure(apiFetch("/x"));
    expect(e.kind).toBe(kind);
    expect(e.status).toBe(status);
  });

  it("keeps the API's message, code and request id from the error envelope", async () => {
    fetchMock.mockResolvedValue(
      json(422, {
        error: { code: "INVALID_RANGE", message: "End is before start", requestId: "req-9" },
      }),
    );
    const e = await failure(apiFetch("/x"));
    expect(e).toMatchObject({
      kind: "validation",
      message: "End is before start",
      code: "INVALID_RANGE",
      requestId: "req-9",
    });
  });

  it("falls back to the x-request-id header and the status text", async () => {
    fetchMock.mockResolvedValue(
      new Response("not json", {
        status: 500,
        statusText: "Internal Server Error",
        headers: { "x-request-id": "req-h" },
      }),
    );
    const e = await failure(apiFetch("/x"));
    expect(e.message).toBe("Internal Server Error");
    expect(e.requestId).toBe("req-h");
  });

  it("reports a network failure as unreachable", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const e = await failure(apiFetch("/x"));
    expect(e.kind).toBe("unreachable");
    expect(e.message).toContain(API_BASE_URL);
  });
});

describe("apiFetch session refresh", () => {
  it("refreshes an expired session once and retries with the new token", async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: "SESSION_EXPIRED" } }))
      .mockResolvedValueOnce(json(200, { ok: 1 }));
    auth.refreshSession.mockImplementation(async () => {
      auth.token = "tok-2";
      return { data: {} };
    });
    await expect(apiFetch("/campaigns")).resolves.toEqual({ ok: 1 });
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(call(1).headers.Authorization).toBe("Bearer tok-2");
  });

  it("does not refresh for other 401s", async () => {
    fetchMock.mockResolvedValue(json(401, { error: { code: "INVALID_TOKEN" } }));
    const e = await failure(apiFetch("/campaigns"));
    expect(e.kind).toBe("unauthenticated");
    expect(auth.refreshSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up as unauthenticated when the refresh fails", async () => {
    fetchMock.mockImplementation(async () => json(401, { error: { code: "SESSION_EXPIRED" } }));
    auth.refreshSession.mockResolvedValue({ data: null });
    const e = await failure(apiFetch("/campaigns"));
    expect(e.kind).toBe("unauthenticated");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("shouldRetry", () => {
  it("retries server errors and unknown failures up to twice", () => {
    const server = new ApiError("server", "boom", 500);
    expect(shouldRetry(0, server)).toBe(true);
    expect(shouldRetry(1, server)).toBe(true);
    expect(shouldRetry(2, server)).toBe(false);
    expect(shouldRetry(0, new Error("x"))).toBe(true);
  });

  it.each([
    "unreachable",
    "not-implemented",
    "unauthenticated",
    "forbidden",
    "validation",
  ] as const)("never retries %s, which won't change on its own", (kind) => {
    expect(shouldRetry(0, new ApiError(kind, "x"))).toBe(false);
  });
});
