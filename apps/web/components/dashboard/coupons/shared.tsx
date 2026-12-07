"use client";

import { cn } from "@/lib/utils";
import type { CouponCode, CouponStatus, CouponSummary } from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";

const DOT =
  "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium before:size-1.5 before:rounded-full";

const STATUS: Record<CouponStatus, string> = {
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  paused: "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500",
  ended: "bg-muted text-muted-foreground before:bg-muted-foreground/40",
};

export function CouponStatusBadge({ status }: { status: CouponStatus }) {
  return <span className={cn(DOT, "capitalize", STATUS[status])}>{status}</span>;
}

export const CODE_STATUS: Record<CouponCode["status"], { label: string; style: string }> = {
  issued: {
    label: "Not used",
    style: "bg-violet-500/10 text-violet-700 dark:text-violet-300 before:bg-violet-500",
  },
  redeemed: {
    label: "Redeemed",
    style: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  },
  expired: {
    label: "Expired",
    style: "bg-muted text-muted-foreground before:bg-muted-foreground/60",
  },
  void: { label: "Void", style: "bg-muted text-muted-foreground before:bg-muted-foreground/40" },
};

export function CodeStatusBadge({ status }: { status: CouponCode["status"] }) {
  const s = CODE_STATUS[status];
  return <span className={cn(DOT, s.style)}>{s.label}</span>;
}

export function discountText(d: CouponSummary["discount"]) {
  const off = d.kind === "percent" ? `${d.value}% off` : `₹${formatNumber(d.value)} off`;
  return d.minSpend ? `${off} orders over ₹${formatNumber(d.minSpend)}` : off;
}

export function scopeText(c: Pick<CouponSummary, "businesses">) {
  if (c.businesses === "all") return "Every business";
  if (c.businesses.length === 1) return c.businesses[0].name;
  return `${c.businesses.length} businesses`;
}

export function kindText(c: Pick<CouponSummary, "kind" | "source">) {
  if (c.source.kind === "reward") return "From a reward";
  return c.kind === "shared" ? "Shared code" : "Single-use codes";
}

/** Redeemed out of what's possible: codes issued, or the usage limit for a shared code. */
export function usage(c: CouponSummary) {
  const cap = c.kind === "shared" ? c.usageLimit : c.stats.issued;
  return { used: c.stats.redeemed, cap, rate: cap ? c.stats.redeemed / cap : null };
}
