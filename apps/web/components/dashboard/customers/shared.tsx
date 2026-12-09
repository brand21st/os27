"use client";

import { Mail, MessageCircle, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  ConsentChannel,
  CustomerActivity,
  CustomerSummary,
  LoyaltyTierId,
} from "@/lib/dashboard/contracts";

const DOT =
  "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium before:size-1.5 before:rounded-full";

const ACTIVITY: Record<CustomerActivity, { label: string; style: string }> = {
  new: { label: "New", style: "bg-sky-500/10 text-sky-700 dark:text-sky-300 before:bg-sky-500" },
  active: {
    label: "Active",
    style: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  },
  lapsed: {
    label: "Lapsed",
    style: "bg-muted text-muted-foreground before:bg-muted-foreground/50",
  },
};

export function ActivityBadge({ activity }: { activity: CustomerActivity }) {
  const a = ACTIVITY[activity];
  return <span className={cn(DOT, a.style)}>{a.label}</span>;
}

const TIER: Record<LoyaltyTierId, string> = {
  bronze: "border-amber-700/30 bg-amber-700/10 text-amber-800 dark:text-amber-300",
  silver: "border-slate-400/40 bg-slate-400/10 text-slate-700 dark:text-slate-300",
  gold: "border-yellow-500/40 bg-yellow-400/15 text-yellow-800 dark:text-yellow-300",
};

export function TierBadge({ loyalty }: { loyalty: CustomerSummary["loyalty"] }) {
  if (!loyalty) return <span className="text-xs text-muted-foreground">Not a member</span>;
  return (
    <span
      className={cn(
        "inline-flex rounded border px-1.5 py-0.5 text-xs font-medium",
        loyalty.tierId ? TIER[loyalty.tierId] : "border-border text-muted-foreground",
      )}
    >
      {/* Without a loyalty programme there are points but no tiers. */}
      {loyalty.tierName ?? "Member"}
    </span>
  );
}

export const CHANNELS: { id: ConsentChannel; label: string; icon: typeof Mail }[] = [
  { id: "whatsapp", label: "WhatsApp", icon: MessageCircle },
  { id: "sms", label: "SMS", icon: MessageSquare },
  { id: "email", label: "Email", icon: Mail },
];

/** Channels the customer has opted in to; greyed out where they haven't. */
export function ConsentIcons({ consent }: { consent: CustomerSummary["consent"] }) {
  const on = CHANNELS.filter((c) => consent[c.id]);
  return (
    <span
      className="inline-flex items-center gap-1"
      aria-label={
        on.length ? `Opted in to ${on.map((c) => c.label).join(", ")}` : "No marketing consent"
      }
      title={on.length ? `Opted in: ${on.map((c) => c.label).join(", ")}` : "No marketing consent"}
    >
      {CHANNELS.map(({ id, icon: Icon }) => (
        <Icon
          key={id}
          aria-hidden
          className={cn("size-3.5", consent[id] ? "text-primary" : "text-muted-foreground/30")}
        />
      ))}
    </span>
  );
}

export function initials(label: string) {
  return label
    .replace(".", "")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}
