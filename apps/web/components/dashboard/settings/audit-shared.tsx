"use client";

import Link from "next/link";
import type { AuditCategory, AuditEntry } from "@/lib/dashboard/contracts";

export const CATEGORY_LABEL: Record<AuditCategory, string> = {
  team: "Team",
  settings: "Settings",
  billing: "Billing",
  customers: "Customers",
  campaigns: "Campaigns",
  network: "Businesses and locations",
  rewards: "Rewards and coupons",
  integrations: "API and webhooks",
  festival: "Festival",
  contests: "Contests",
  challenges: "Challenges",
  leaderboards: "Leaderboards",
  gamification: "Levels and achievements",
  sponsors: "Sponsors",
  intelligence: "AI Intelligence",
  automations: "Automations",
  experiments: "A/B experiments",
};

const ROUTES: Record<string, string> = {
  member: "/dashboard/team",
  customer: "/dashboard/customers",
  campaign: "/dashboard/campaigns",
  coupon: "/dashboard/coupons",
  reward: "/dashboard/rewards",
  business: "/dashboard/businesses",
  location: "/dashboard/locations",
  webhook: "/dashboard/api/webhooks",
  contest: "/dashboard/contests",
  challenge: "/dashboard/challenges",
  leaderboard: "/dashboard/leaderboards",
  gamification: "/dashboard/gamification",
  sponsor: "/dashboard/sponsors",
  workflow: "/dashboard/automations",
  experiment: "/dashboard/experiments",
};

export function auditTargetHref(t: NonNullable<AuditEntry["target"]>) {
  const base = ROUTES[t.type];
  return base ? `${base}/${encodeURIComponent(t.id)}` : null;
}

export function AuditTarget({ target }: { target: AuditEntry["target"] }) {
  if (!target) return <span className="text-muted-foreground">—</span>;
  const href = auditTargetHref(target);
  return href ? (
    <Link href={href} className="hover:underline">
      {target.name}
    </Link>
  ) : (
    <span>{target.name}</span>
  );
}

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
