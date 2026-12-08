"use client";

import type { BillingInterval, BillingOverview, Plan, PlanId } from "@/lib/dashboard/contracts";
import { isUpgrade } from "@/lib/dashboard/demo-billing";
import { cn } from "@/lib/utils";

export const GST_RATE = 0.18;

export function formatMoney(n: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(n);
}

export const intervalLabel = (i: BillingInterval) => (i === "month" ? "monthly" : "yearly");
export const perInterval = (i: BillingInterval) => (i === "month" ? "/month" : "/year");

/** Same rule the API applies: upgrades (and moving to yearly) start now, the rest wait. */
export function changeTiming(
  b: Pick<BillingOverview, "plan">,
  plan: PlanId,
  interval: BillingInterval,
) {
  return isUpgrade(b.plan, plan) || (plan === b.plan && interval === "year") ? "now" : "period_end";
}

export const STATUS: Record<BillingOverview["status"], { label: string; style: string }> = {
  active: {
    label: "Active",
    style: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  past_due: {
    label: "Payment failed",
    style: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300",
  },
  cancelled: { label: "Cancelled", style: "border-border bg-muted text-muted-foreground" },
};

export function SubscriptionBadge({
  b,
}: {
  b: Pick<BillingOverview, "status" | "cancelAtPeriodEnd">;
}) {
  const s =
    b.status === "active" && b.cancelAtPeriodEnd
      ? {
          label: "Ends at period close",
          style: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
        }
      : STATUS[b.status];
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium",
        s.style,
      )}
    >
      {s.label}
    </span>
  );
}

export function planName(plans: Plan[] | undefined, id: PlanId) {
  return plans?.find((p) => p.id === id)?.name ?? id;
}

export const PROVIDER_NOTE =
  "Card details and invoice PDFs stay with the payment provider. This opens their secure page once billing goes live; it can’t be tried in demo mode.";

/** A card works through the last day of its expiry month. */
export function isCardExpired(pm: BillingOverview["paymentMethod"], now: number) {
  if (!pm) return false;
  const d = new Date(now);
  return pm.expYear * 12 + pm.expMonth < d.getUTCFullYear() * 12 + d.getUTCMonth() + 1;
}
