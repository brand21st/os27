import { beforeEach, describe, expect, it, vi } from "vitest";

// Session handling in the API client: record a session once, send it on every request,
// and sign this device out when the API says the session has ended.

const signOut = vi.fn(async () => ({ error: null }));
let token: string | null = null;

vi.mock("@/lib/insforge", () => ({
  insforgeConfigured: true,
  accessToken: async () => token,
  getInsforge: () => ({ auth: { signOut, refreshSession: async () => ({ data: null }) } }),
}));

const { apiFetch, endSession } = await import("./api");
const { describeDevice } = await import("./session-queries");

const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";

const jwtFor = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const assign = vi.fn();
let calls: { url: string; method: string; headers: Record<string, string> }[];

function routeFetch(handler: (url: string, method: string) => Response) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | string, init: RequestInit = {}) => {
      const url = String(input);
      const method = init.method ?? "GET";
      calls.push({ url, method, headers: init.headers as Record<string, string> });
      return handler(url, method);
    }),
  );
}

beforeEach(() => {
  token = jwtFor(USER);
  signOut.mockClear();
  assign.mockClear();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("window", { location: { pathname: "/dashboard/qr", search: "?tab=1", assign } });
});

describe("API sessions", () => {
  it("records a session once and sends it on every request", async () => {
    routeFetch((url, method) =>
      url.endsWith("/sessions") && method === "POST"
        ? json(201, { id: SESSION })
        : json(200, { items: [] }),
    );

    await apiFetch("/organizations", { org: null });
    await apiFetch("/organizations", { org: null });

    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    const reads = calls.filter((c) => c.url.endsWith("/organizations"));
    expect(reads.map((c) => c.headers["X-Session-Id"])).toEqual([SESSION, SESSION]);
  });

  it("starts a new session when a different user signs in", async () => {
    routeFetch((url, method) =>
      url.endsWith("/sessions") && method === "POST" ? json(201, { id: SESSION }) : json(200, {}),
    );
    await apiFetch("/organizations", { org: null });
    token = jwtFor("33333333-3333-4333-8333-333333333333");
    await apiFetch("/organizations", { org: null });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
  });

  it("signs this device out when the API says the session ended", async () => {
    routeFetch((url, method) =>
      url.endsWith("/sessions") && method === "POST"
        ? json(201, { id: SESSION })
        : json(401, { error: { code: "SESSION_ENDED", message: "This session has ended." } }),
    );

    await expect(apiFetch("/organizations", { org: null })).rejects.toMatchObject({
      code: "SESSION_ENDED",
    });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("engage:session")).toBeNull();
    expect(assign).toHaveBeenCalledWith(
      `/login?ended=1&next=${encodeURIComponent("/dashboard/qr?tab=1")}`,
    );
  });

  it("ends the session on the API when signing out", async () => {
    routeFetch((url, method) =>
      url.endsWith("/sessions") && method === "POST" ? json(201, { id: SESSION }) : json(204, null),
    );
    await apiFetch("/sessions/current", { method: "DELETE", org: null });
    calls = [];

    await endSession();

    expect(calls).toEqual([
      expect.objectContaining({
        method: "DELETE",
        url: expect.stringMatching(/\/sessions\/current$/),
        headers: expect.objectContaining({ "X-Session-Id": SESSION }),
      }),
    ]);
    expect(localStorage.getItem("engage:session")).toBeNull();
  });
});

describe("describeDevice", () => {
  it.each([
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36",
      "Chrome on Windows",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
      "Safari on iOS",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0",
      "Edge on macOS",
    ],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0", "Firefox on Linux"],
    [null, "Unknown device"],
  ])("%s → %s", (ua, expected) => {
    expect(describeDevice(ua)).toBe(expected);
  });
});
