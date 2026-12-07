"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Check, ChevronRight, Circle, Gift, QrCode, ScanLine, Store, UserPlus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { OverviewResponse } from "@/lib/dashboard/contracts";
import { CAMPAIGN_TYPE_BY_ID } from "@/lib/dashboard/campaign-types";
import { formatNumber, relativeTime } from "@/lib/dashboard/format";
import { CampaignStatusBadge } from "../campaign-status";
import { EmptyState } from "../states";

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col rounded-lg border bg-card", className)}>
      <header className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="text-sm font-medium">{title}</h2>
        {action}
      </header>
      <div className="min-w-0 flex-1 p-4">{children}</div>
    </section>
  );
}

const SERIES = {
  customers: { label: "Customers (cumulative)", color: "var(--chart-1)" },
  engagements: { label: "Engagements per day", color: "var(--chart-3)" },
} as const;

export function GrowthChart({
  data,
  className,
}: {
  data: OverviewResponse["growth"];
  className?: string;
}) {
  const [series, setSeries] = useState<keyof typeof SERIES>("customers");
  const points = data.map((d) => ({
    ...d,
    label: new Date(d.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
  }));
  return (
    <Panel
      title="Customer growth"
      className={className}
      action={
        <div
          role="tablist"
          aria-label="Chart series"
          className="flex rounded-md bg-muted p-0.5 text-xs"
        >
          {(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((k) => (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={series === k}
              onClick={() => setSeries(k)}
              className={cn(
                "rounded px-2 py-0.5 capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                series === k
                  ? "bg-card font-medium text-foreground shadow-xs"
                  : "text-muted-foreground",
              )}
            >
              {k}
            </button>
          ))}
        </div>
      }
    >
      {points.length === 0 ? (
        <EmptyState title="No activity in this period" className="h-64" />
      ) : (
        <div
          className="h-64"
          role="img"
          aria-label={`${SERIES[series].label} over the selected period`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
              <defs>
                <linearGradient id="growthFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={SERIES[series].color} stopOpacity={0.18} />
                  <stop offset="100%" stopColor={SERIES[series].color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                minTickGap={24}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={48}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                tickFormatter={(v: number) => formatNumber(v, { compact: true })}
                domain={["auto", "auto"]}
              />
              <ChartTooltip
                cursor={{ stroke: "var(--border)" }}
                contentStyle={{
                  background: "var(--popover)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 12,
                  color: "var(--popover-foreground)",
                }}
                formatter={(v) => [formatNumber(Number(v)), SERIES[series].label]}
              />
              <Area
                type="monotone"
                dataKey={series}
                stroke={SERIES[series].color}
                strokeWidth={2}
                fill="url(#growthFill)"
                animationDuration={500}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}

export function ActiveCampaigns({
  items,
  className,
}: {
  items: OverviewResponse["activeCampaigns"];
  className?: string;
}) {
  return (
    <Panel
      title="Active campaigns"
      className={className}
      action={
        <Link
          href="/dashboard/campaigns"
          className="inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline"
        >
          All campaigns <ChevronRight className="size-3" />
        </Link>
      }
    >
      {items.length === 0 ? (
        <EmptyState title="No campaigns yet">
          Create your first campaign to start engaging customers.
        </EmptyState>
      ) : (
        <ul className="-my-2 divide-y">
          {items.map((c) => {
            const Icon = CAMPAIGN_TYPE_BY_ID[c.type].icon;
            return (
              <li key={c.id} className="flex items-center gap-3 py-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted/50">
                  <Icon className="size-4 text-muted-foreground" />
                </span>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/dashboard/campaigns/${c.id}`}
                    className="block truncate text-sm font-medium hover:underline"
                  >
                    {c.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {CAMPAIGN_TYPE_BY_ID[c.type].label} · {formatNumber(c.participants)}{" "}
                    participants
                  </p>
                </div>
                <p className="hidden text-right text-xs text-muted-foreground sm:block">
                  <span className="block font-medium text-foreground tabular">
                    {formatNumber(c.verifiedConversions)}
                  </span>
                  verified
                </p>
                <CampaignStatusBadge status={c.status} />
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

const ACTIVITY_ICON = {
  joined: UserPlus,
  scan: QrCode,
  visit_verified: Store,
  reward_claimed: Gift,
  reward_redeemed: ScanLine,
} as const;

const ACTIVITY_LABEL = {
  joined: "joined",
  scan: "scanned",
  visit_verified: "verified a visit",
  reward_claimed: "claimed a reward",
  reward_redeemed: "redeemed a reward",
} as const;

export function LiveActivity({
  items,
  className,
}: {
  items: OverviewResponse["activity"];
  className?: string;
}) {
  return (
    <Panel
      title="Live customer activity"
      className={className}
      action={
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500/60 motion-reduce:hidden" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
          </span>
          Latest events
        </span>
      }
    >
      {items.length === 0 ? (
        <EmptyState title="No activity yet">
          Scans, visits and redemptions show up here as they happen.
        </EmptyState>
      ) : (
        <ol className="space-y-3">
          {items.map((a) => {
            const Icon = ACTIVITY_ICON[a.kind];
            return (
              <li key={a.id} className="flex gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full border bg-muted/50">
                  <Icon className="size-3.5 text-muted-foreground" />
                </span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate">
                    <span className="font-medium">{a.customerLabel}</span>{" "}
                    <span className="text-muted-foreground">{ACTIVITY_LABEL[a.kind]}</span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{a.detail}</p>
                </div>
                <time dateTime={a.at} className="shrink-0 text-xs text-muted-foreground tabular">
                  {relativeTime(a.at)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

export function CampaignFunnel({
  stages,
  className,
}: {
  stages: OverviewResponse["funnel"];
  className?: string;
}) {
  const top = stages[0]?.count ?? 0;
  return (
    <Panel title="Campaign funnel" className={className}>
      {top === 0 ? (
        <EmptyState title="No funnel data yet">
          The funnel fills in once customers start scanning.
        </EmptyState>
      ) : (
        <ol className="space-y-3">
          {stages.map((s, i) => {
            const pct = (s.count / top) * 100;
            const fromPrev =
              i > 0 && stages[i - 1].count > 0 ? (s.count / stages[i - 1].count) * 100 : null;
            return (
              <li key={s.stage}>
                <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                  <span>{s.stage}</span>
                  <span className="text-xs text-muted-foreground tabular">
                    <span className="font-medium text-foreground">{formatNumber(s.count)}</span>
                    {fromPrev !== null && ` · ${fromPrev.toFixed(0)}% of previous`}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-500"
                    style={{ width: `${Math.max(pct, 1.5)}%`, opacity: 1 - i * 0.14 }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

const ONBOARDING = [
  { label: "Complete business profile", href: "/dashboard/settings" },
  { label: "Add business location", href: "/dashboard/locations" },
  { label: "Create first campaign", href: "/dashboard/campaigns/create" },
  { label: "Generate QR code", href: "/dashboard/qr" },
  { label: "Configure first reward", href: "/dashboard/rewards" },
  { label: "Publish campaign", href: "/dashboard/campaigns" },
  { label: "Monitor customer engagement", href: "/dashboard" },
];

/** Completion comes from the API (organisation onboarding state); the demo passes a fixed count. */
export function OnboardingChecklist({ completed }: { completed: number }) {
  if (completed >= ONBOARDING.length) return null;
  return (
    <Panel
      title="Get set up"
      action={
        <span className="text-xs text-muted-foreground tabular">
          {completed} of {ONBOARDING.length} done
        </span>
      }
    >
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full bg-primary"
          style={{ width: `${(completed / ONBOARDING.length) * 100}%` }}
        />
      </div>
      <ol className="grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
        {ONBOARDING.map((step, i) => {
          const done = i < completed;
          return (
            <li key={step.label}>
              <Link
                href={step.href}
                className={cn(
                  "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
                  done && "text-muted-foreground",
                )}
              >
                {done ? (
                  <Check className="size-4 shrink-0 text-emerald-600" />
                ) : (
                  <Circle
                    className={cn(
                      "size-4 shrink-0",
                      i === completed ? "text-primary" : "text-muted-foreground/50",
                    )}
                  />
                )}
                <span className={cn(done && "line-through")}>{step.label}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
