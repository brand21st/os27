"use client";

import type { BillingInterval, BillingOverview, Plan, PlanId } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";

export function formatMoney(n: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: Number.isInteger(n) ? 0 : 2,
  }).format(n);
}

export const intervalLabel = (i: BillingInterval) => (i === "month" ? "monthly" : "yearly");
export const perInterval = (i: BillingInterval) => (i === "month" ? "/month" : "/year");

export const STATUS: Record<BillingOverview["status"], { label: string; style: string }> = {
  none: { label: "No plan", style: "border-border bg-muted text-muted-foreground" },
  activating: {
    label: "Starting",
    style: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  active: {
    label: "Active",
    style: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  past_due: {
    label: "Payment failed",
    style: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300",
  },
  paused: {
    label: "Paused",
    style: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  cancelled: { label: "Ended", style: "border-border bg-muted text-muted-foreground" },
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

export function planName(plans: Plan[] | undefined, id: PlanId | null) {
  if (!id) return "No plan";
  return plans?.find((p) => p.id === id)?.name ?? id;
}

/** A subscription that is still running; switches wait for its period to end. */
export const isRunning = (b: Pick<BillingOverview, "status">) =>
  b.status === "active" || b.status === "paused" || b.status === "past_due";

export const RAZORPAY_NOTE =
  "Payments go through Razorpay Checkout. Card, UPI and bank details stay with Razorpay; Engage OS never sees them.";
