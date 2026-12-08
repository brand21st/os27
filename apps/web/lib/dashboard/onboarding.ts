"use client";

/*
 * Guided onboarding for new businesses (spec §21). There is no separate onboarding API: each
 * step reads the same list endpoints the module pages already use, so a step is "done" only when
 * the data really exists. A step whose endpoint fails is "unknown" and never counts as done.
 */
import { useCustomers } from "./customer-queries";
import { formatNumber } from "./format";
import { useLocations } from "./network-queries";
import { useQrCodes } from "./qr-queries";
import { useCampaigns } from "./queries";
import { useRewards } from "./reward-queries";
import { useOrgSettings } from "./settings-queries";

export type StepState = "done" | "todo" | "unknown" | "loading";

export interface OnboardingStep {
  id: string;
  title: string;
  why: string;
  href: string;
  cta: string;
  /** Moved to the step's page to do the work; that page enforces permissions itself. */
  endpoint: string;
  state: StepState;
  /** What was found, e.g. "2 locations". */
  detail: string | null;
  error: unknown;
  retry: () => void;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${formatNumber(n)} ${n === 1 ? one : many}`;

interface Q<T> {
  data: T | undefined;
  isPending: boolean;
  error: unknown;
  refetch: () => unknown;
}

function step<T>(
  base: Omit<OnboardingStep, "state" | "detail" | "error" | "retry">,
  q: Q<T>,
  check: (d: T) => { done: boolean; detail: string | null },
): OnboardingStep {
  const retry = () => void q.refetch();
  if (q.data !== undefined) {
    const r = check(q.data);
    return { ...base, state: r.done ? "done" : "todo", detail: r.detail, error: null, retry };
  }
  if (q.error) return { ...base, state: "unknown", detail: null, error: q.error, retry };
  return { ...base, state: "loading", detail: null, error: null, retry };
}

export function useOnboarding() {
  const settings = useOrgSettings();
  const locations = useLocations({ q: "", businessId: "all", status: "all" });
  const campaigns = useCampaigns({ status: "all", q: "", page: 1, pageSize: 1 });
  const live = useCampaigns({ status: "active", q: "", page: 1, pageSize: 1 });
  const qr = useQrCodes({ q: "", type: "all", status: "all", locationId: "all" });
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  const customers = useCustomers({
    q: "",
    activity: "all",
    tier: "all",
    consent: "all",
    sort: "recent",
    page: 1,
  });

  const steps: OnboardingStep[] = [
    step(
      {
        id: "profile",
        title: "Complete business profile",
        why: "Customers see your name on every page, and receipts and reports use your time zone and currency.",
        href: "/dashboard/settings",
        cta: "Edit profile",
        endpoint: "GET /api/v1/organization",
      },
      settings,
      (s) => {
        const missing = [!s.contactEmail && "contact email", !s.timezone && "time zone"].filter(
          Boolean,
        );
        return {
          done: missing.length === 0,
          detail: missing.length ? `Missing ${missing.join(" and ")}` : s.name,
        };
      },
    ),
    step(
      {
        id: "location",
        title: "Add business location",
        why: "QR codes, staff confirmations and reward pickups all happen at a location.",
        href: "/dashboard/locations",
        cta: "Add a location",
        endpoint: "GET /api/v1/locations",
      },
      locations,
      (l) => ({ done: l.length > 0, detail: l.length ? plural(l.length, "location") : null }),
    ),
    step(
      {
        id: "campaign",
        title: "Create first campaign",
        why: "A campaign is what customers join: a treasure hunt, a stamp card, a scan-and-win.",
        href: "/dashboard/campaigns/create",
        cta: "Create a campaign",
        endpoint: "GET /api/v1/campaigns",
      },
      campaigns,
      (c) => ({ done: c.total > 0, detail: c.total ? plural(c.total, "campaign") : null }),
    ),
    step(
      {
        id: "qr",
        title: "Generate QR code",
        why: "Customers start by scanning. Print a code for the counter, a poster or a table.",
        href: "/dashboard/qr",
        cta: "Create a QR code",
        endpoint: "GET /api/v1/qr-codes",
      },
      qr,
      (c) => ({ done: c.length > 0, detail: c.length ? plural(c.length, "QR code") : null }),
    ),
    step(
      {
        id: "reward",
        title: "Configure first reward",
        why: "Give people a reason to come back: a free item, a discount or a prize draw entry.",
        href: "/dashboard/rewards/new",
        cta: "Add a reward",
        endpoint: "GET /api/v1/rewards",
      },
      rewards,
      (r) => ({ done: r.length > 0, detail: r.length ? plural(r.length, "reward") : null }),
    ),
    step(
      {
        id: "publish",
        title: "Publish campaign",
        why: "Drafts are invisible to customers. Publishing makes the campaign’s QR codes live.",
        href: "/dashboard/campaigns",
        cta: "Review campaigns",
        endpoint: "GET /api/v1/campaigns?status=active",
      },
      live,
      (c) => ({
        done: c.total > 0,
        detail: c.total ? `${plural(c.total, "campaign")} live` : null,
      }),
    ),
    step(
      {
        id: "engagement",
        title: "Monitor customer engagement",
        why: "Once customers join, analytics show what brings them back and what to try next.",
        href: "/dashboard/analytics",
        cta: "Open analytics",
        endpoint: "GET /api/v1/customers",
      },
      customers,
      (c) => ({
        done: c.total > 0,
        detail: c.total
          ? `${plural(c.total, "customer")} so far`
          : "Waiting for your first customer",
      }),
    ),
  ];

  const done = steps.filter((s) => s.state === "done").length;
  return {
    steps,
    done,
    total: steps.length,
    loading: steps.some((s) => s.state === "loading"),
    complete: done === steps.length,
    next: steps.find((s) => s.state !== "done") ?? null,
  };
}
