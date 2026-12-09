import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";

/*
 * useOnboarding only combines the list hooks the module pages already use, so it can be called
 * directly with those hooks faked: each returns the query state set in `q` below.
 */
type Q = { data: unknown; isPending: boolean; error: unknown; refetch: () => unknown };
const { q, hook } = vi.hoisted(() => {
  const q = {} as Record<string, Q>;
  return { q, hook: (key: string) => () => q[key] };
});

vi.mock("./settings-queries", () => ({ useOrgSettings: hook("settings") }));
vi.mock("./network-queries", () => ({ useLocations: hook("locations") }));
vi.mock("./qr-queries", () => ({ useQrCodes: hook("qr") }));
vi.mock("./reward-queries", () => ({ useRewards: hook("rewards") }));
vi.mock("./customer-queries", () => ({ useCustomers: hook("customers") }));
vi.mock("./queries", () => ({
  // The guide asks for all campaigns, and separately for the active (published) ones.
  useCampaigns: (f: { status: string }) => q[f.status === "active" ? "live" : "campaigns"],
}));

import { useOnboarding } from "./onboarding";

const ok = (data: unknown): Q => ({ data, isPending: false, error: null, refetch: vi.fn() });
const loading = (): Q => ({ data: undefined, isPending: true, error: null, refetch: vi.fn() });
const failed = (error: unknown): Q => ({
  data: undefined,
  isPending: false,
  error,
  refetch: vi.fn(),
});

const profile = { name: "Corner Café", contactEmail: "hi@cafe.test", timezone: "Asia/Kolkata" };

/** A business that has done everything. */
function allDone() {
  q.settings = ok(profile);
  q.locations = ok([{ id: "l1" }, { id: "l2" }]);
  q.campaigns = ok({ items: [], total: 3 });
  q.qr = ok([{ id: "q1" }]);
  q.rewards = ok([{ id: "r1" }]);
  q.live = ok({ items: [], total: 1 });
  q.customers = ok({ items: [], total: 1250 });
}

/** A brand-new business. */
function nothingYet() {
  q.settings = ok({ name: "New Co", contactEmail: "", timezone: "" });
  q.locations = ok([]);
  q.campaigns = ok({ items: [], total: 0 });
  q.qr = ok([]);
  q.rewards = ok([]);
  q.live = ok({ items: [], total: 0 });
  q.customers = ok({ items: [], total: 0 });
}

const state = (o: ReturnType<typeof useOnboarding>) =>
  Object.fromEntries(o.steps.map((s) => [s.id, s.state]));

beforeEach(() => {
  for (const k of Object.keys(q)) delete q[k];
});

describe("useOnboarding", () => {
  it("lists the seven steps in order", () => {
    allDone();
    expect(useOnboarding().steps.map((s) => s.id)).toEqual([
      "profile",
      "location",
      "campaign",
      "qr",
      "reward",
      "publish",
      "engagement",
    ]);
  });

  it("a new business has everything to do, starting with its profile", () => {
    nothingYet();
    const o = useOnboarding();
    expect(o.done).toBe(0);
    expect(o.total).toBe(7);
    expect(o.complete).toBe(false);
    expect(o.loading).toBe(false);
    expect(o.next?.id).toBe("profile");
    expect(Object.values(state(o))).toEqual(Array(7).fill("todo"));
  });

  it("is complete when the data for every step exists", () => {
    allDone();
    const o = useOnboarding();
    expect(o.done).toBe(7);
    expect(o.complete).toBe(true);
    expect(o.next).toBeNull();
  });

  it("describes what it found, with formatted counts", () => {
    allDone();
    const detail = Object.fromEntries(useOnboarding().steps.map((s) => [s.id, s.detail]));
    expect(detail).toMatchObject({
      profile: "Corner Café",
      location: "2 locations",
      campaign: "3 campaigns",
      qr: "1 QR code",
      reward: "1 reward",
      publish: "1 campaign live",
    });
    expect(detail.engagement).toMatch(/^1[,.]?250 customers so far$/);
  });

  it("names what the profile is missing", () => {
    allDone();
    q.settings = ok({ ...profile, contactEmail: "", timezone: "" });
    const s = useOnboarding().steps[0]!;
    expect(s.state).toBe("todo");
    expect(s.detail).toBe("Missing contact email and time zone");
  });

  it("can be done in any order: next is the first step not done", () => {
    allDone();
    q.qr = ok([]);
    q.customers = ok({ items: [], total: 0 });
    const o = useOnboarding();
    expect(o.done).toBe(5);
    expect(o.next?.id).toBe("qr");
  });

  it("a drafted but unpublished campaign doesn't count as published", () => {
    allDone();
    q.live = ok({ items: [], total: 0 });
    expect(state(useOnboarding())).toMatchObject({ campaign: "done", publish: "todo" });
  });

  it("is loading while any step is still loading, and loading steps don't count", () => {
    allDone();
    q.rewards = loading();
    const o = useOnboarding();
    expect(o.loading).toBe(true);
    expect(o.done).toBe(6);
    expect(o.complete).toBe(false);
  });

  it("a step whose endpoint fails is unknown, never done, and can be retried", () => {
    allDone();
    const err = new ApiError("forbidden", "No access", 403);
    q.customers = failed(err);
    const o = useOnboarding();
    const s = o.steps.find((x) => x.id === "engagement")!;
    expect(s.state).toBe("unknown");
    expect(s.error).toBe(err);
    expect(o.done).toBe(6);
    expect(o.complete).toBe(false);
    s.retry();
    expect(q.customers.refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps showing data it already has while a refetch fails", () => {
    allDone();
    q.locations = { ...ok([{ id: "l1" }]), error: new ApiError("server", "boom", 500) };
    expect(useOnboarding().steps[1]!.state).toBe("done");
  });
});
