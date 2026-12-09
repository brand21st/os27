"use client";

import {
  BadgePercent,
  ChevronLeft,
  ChevronRight,
  Coins,
  Crown,
  Gift,
  Handshake,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  ClaimStatus,
  EligibilityCondition,
  EligibilityRule,
  LedgerReason,
  Reward,
  RewardInventory,
  RewardStatus,
  RewardType,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { PAGE_SIZE } from "@/lib/dashboard/reward-queries";

export const REWARD_TYPES: Record<RewardType, { label: string; help: string; icon: LucideIcon }> = {
  physical_gift: {
    label: "Physical gift",
    help: "An item the customer collects in person.",
    icon: Gift,
  },
  discount_coupon: {
    label: "Discount coupon",
    help: "Money or percentage off, redeemed at the till.",
    icon: BadgePercent,
  },
  digital: {
    label: "Digital reward",
    help: "A download, code or e-ticket delivered in the app.",
    icon: Smartphone,
  },
  points: {
    label: "Points",
    help: "Points added to the customer’s wallet.",
    icon: Coins,
  },
  sponsor: {
    label: "Sponsor reward",
    help: "Provided and paid for by a sponsor.",
    icon: Handshake,
  },
  loyalty_benefit: {
    label: "Loyalty benefit",
    help: "A perk for members of a loyalty tier.",
    icon: Crown,
  },
};
export const REWARD_TYPE_ORDER = Object.keys(REWARD_TYPES) as RewardType[];

export function RewardTypeLabel({ type, className }: { type: RewardType; className?: string }) {
  const { label, icon: Icon } = REWARD_TYPES[type];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm", className)}>
      <Icon className="size-3.5 text-muted-foreground" />
      {label}
    </span>
  );
}

const DOT =
  "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium before:size-1.5 before:rounded-full";

const REWARD_STATUS: Record<RewardStatus, string> = {
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  draft: "bg-muted text-muted-foreground before:bg-muted-foreground/60",
  paused: "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500",
  archived: "bg-muted text-muted-foreground before:bg-muted-foreground/40",
};

export function RewardStatusBadge({ status }: { status: RewardStatus }) {
  return <span className={cn(DOT, "capitalize", REWARD_STATUS[status])}>{status}</span>;
}

export const CLAIM_STATUS: Record<ClaimStatus, { label: string; help: string; style: string }> = {
  reserved: {
    label: "Reserved",
    help: "Held for up to 15 minutes while the claim is confirmed.",
    style: "bg-sky-500/10 text-sky-700 dark:text-sky-300 before:bg-sky-500",
  },
  claimed: {
    label: "Claimed",
    help: "Confirmed. Waiting to be redeemed with a single-use token.",
    style: "bg-violet-500/10 text-violet-700 dark:text-violet-300 before:bg-violet-500",
  },
  redeemed: {
    label: "Redeemed",
    help: "Used. The token can’t be used again.",
    style: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  },
  expired: {
    label: "Expired",
    help: "Not redeemed in time. The item went back to stock.",
    style: "bg-muted text-muted-foreground before:bg-muted-foreground/60",
  },
  cancelled: {
    label: "Cancelled",
    help: "Cancelled. The item went back to stock and points were refunded.",
    style: "bg-muted text-muted-foreground before:bg-muted-foreground/40",
  },
};

export function ClaimStatusBadge({ status }: { status: ClaimStatus }) {
  const s = CLAIM_STATUS[status];
  return (
    <span className={cn(DOT, s.style)} title={s.help}>
      {s.label}
    </span>
  );
}

export const LEDGER_REASONS: Record<LedgerReason, string> = {
  checkpoint_verified: "Checkpoint verified",
  campaign_rule: "Campaign rule",
  reward_claim: "Reward claim",
  claim_refund: "Claim refund",
  points_reward: "Points reward",
  adjustment: "Adjustment",
  expiry: "Expiry",
  loyalty_rule: "Loyalty rule",
  tier_bonus: "Tier bonus",
  challenge: "Challenge",
  automation: "Automation",
};

export const CONDITIONS: Record<
  EligibilityCondition,
  { label: string; kind: "count" | "window" | "ref"; unit?: string }
> = {
  points_balance: { label: "Points balance", kind: "count", unit: "points" },
  verified_visits: { label: "Verified visits", kind: "window", unit: "visits" },
  unique_businesses: { label: "Different businesses visited", kind: "count", unit: "businesses" },
  verified_purchases: { label: "Verified purchases", kind: "window", unit: "purchases" },
  campaign_joined: { label: "Joined a campaign", kind: "ref" },
  hunt_completed: { label: "Finished a treasure hunt", kind: "ref" },
  loyalty_tier: { label: "Loyalty tier", kind: "ref" },
};

const SINGULAR: Record<string, string> = {
  points: "point",
  visits: "visit",
  businesses: "business",
  purchases: "purchase",
};

export function ruleText(r: EligibilityRule) {
  const c = CONDITIONS[r.type];
  switch (r.type) {
    case "campaign_joined":
      return `Joined ${r.refName ?? "a campaign"}`;
    case "hunt_completed":
      return `Finished ${r.refName ?? "a treasure hunt"}`;
    case "loyalty_tier":
      return `${r.refName ?? "A"} tier or higher`;
    default:
      return `At least ${formatNumber(r.min ?? 0)} ${r.min === 1 ? SINGULAR[c.unit ?? ""] : c.unit}${
        c.kind === "window" ? (r.days ? ` in the last ${r.days} days` : " ever") : ""
      }`;
  }
}

export function eligibilityText(e: Reward["eligibility"]) {
  if (e.rules.length === 0) return "Every customer";
  if (e.rules.length === 1) return ruleText(e.rules[0]);
  return `${e.match === "all" ? "All" : "Any"} of ${e.rules.length} conditions`;
}

/** What the customer gets, in one line. */
export function valueText(r: Pick<Reward, "type" | "discount" | "pointsAmount" | "sponsor">) {
  if (r.type === "discount_coupon" && r.discount) {
    const off =
      r.discount.kind === "percent"
        ? `${r.discount.value}% off`
        : `₹${formatNumber(r.discount.value)} off`;
    return r.discount.minSpend ? `${off} over ₹${formatNumber(r.discount.minSpend)}` : off;
  }
  if (r.type === "points") return `+${formatNumber(r.pointsAmount ?? 0)} points`;
  if (r.type === "sponsor" && r.sponsor) return `From ${r.sponsor}`;
  return REWARD_TYPES[r.type].label;
}

const SEGMENTS = [
  { key: "redeemed", label: "Redeemed", className: "bg-emerald-500" },
  { key: "claimed", label: "Claimed", className: "bg-violet-500" },
  { key: "reserved", label: "Reserved", className: "bg-sky-500" },
] as const;

/** Stacked bar: redeemed, claimed and reserved against the total; the rest is available. */
export function InventoryBar({
  inv,
  className,
  legend = false,
}: {
  inv: RewardInventory;
  className?: string;
  legend?: boolean;
}) {
  const used = inv.redeemed + inv.claimed + inv.reserved;
  const denom = inv.total ?? used;
  return (
    <div className={cn("space-y-1.5", className)}>
      <div
        className="flex h-2 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={
          inv.total === null
            ? `Unlimited stock. ${inv.redeemed} redeemed, ${inv.claimed} claimed, ${inv.reserved} reserved.`
            : `${inv.available} of ${inv.total} available. ${inv.redeemed} redeemed, ${inv.claimed} claimed, ${inv.reserved} reserved.`
        }
      >
        {denom > 0 &&
          SEGMENTS.map((s) =>
            inv[s.key] > 0 ? (
              <span
                key={s.key}
                className={s.className}
                style={{ width: `${(inv[s.key] / denom) * 100}%` }}
              />
            ) : null,
          )}
      </div>
      {legend && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {SEGMENTS.map((s) => (
            <li key={s.key} className="inline-flex items-center gap-1">
              <span className={cn("size-2 rounded-full", s.className)} />
              {s.label}{" "}
              <span className="font-medium text-foreground tabular">
                {formatNumber(inv[s.key])}
              </span>
            </li>
          ))}
          <li className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full bg-muted ring-1 ring-border" />
            Available{" "}
            <span className="font-medium text-foreground tabular">
              {inv.available === null ? "Unlimited" : formatNumber(inv.available)}
            </span>
          </li>
        </ul>
      )}
    </div>
  );
}

export function formatDateTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function Pager({
  page,
  total,
  noun,
  onPage,
}: {
  page: number;
  total: number;
  noun: [string, string];
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
      <span>
        {formatNumber(total)} {total === 1 ? noun[0] : noun[1]}
      </span>
      <div className="flex items-center gap-2">
        <span>
          Page {Math.min(page, pages)} of {pages}
        </span>
        <Button
          size="icon-sm"
          variant="outline"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <Button
          size="icon-sm"
          variant="outline"
          aria-label="Next page"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

/** A select-friendly list of options. */
export const asItems = (o: Record<string, string>) =>
  Object.entries(o).map(([value, label]) => ({ value, label }));

export function FilterSelect({
  value,
  onChange,
  items,
  label,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  items: { value: string; label: string }[];
  label: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(String(v))} items={items}>
      <SelectTrigger size="sm" className={cn("w-44", className)} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
