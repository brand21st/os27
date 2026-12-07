"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { Download, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DATE_RANGES, type DateRange } from "@/lib/dashboard/contracts";
import {
  downloadFile,
  formatMetric,
  METRIC_INFO,
  periodChange,
  toCsv,
} from "@/lib/dashboard/format";
import { useLiveStats } from "@/lib/dashboard/live";
import { useOverview } from "@/lib/dashboard/queries";
import { LiveBadge } from "../live-badge";
import { CardSkeleton, DemoBadge, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { AiGrowthCard } from "./ai-growth-card";
import { KpiCard } from "./kpi-card";
import {
  ActiveCampaigns,
  CampaignFunnel,
  GrowthChart,
  LiveActivity,
  OnboardingChecklist,
} from "./panels";

const noop = () => () => {};

function useGreeting() {
  // Client-only: the hour depends on the viewer's clock, so the server renders a neutral greeting.
  return useSyncExternalStore(
    noop,
    () => {
      const h = new Date().getHours();
      return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
    },
    () => "Welcome",
  );
}

export function OverviewPage() {
  const greeting = useGreeting();
  const { user, demo, org, businessId, setBusinessId } = useWorkspace();
  const [range, setRange] = useState<DateRange>("30d");
  const { data, error, isPending, isFetching, refetch } = useOverview(range);
  const businesses = org?.businesses ?? [];
  const live = useLiveStats(demo ? null : (org?.id ?? null), [["overview"]]);

  const exportReport = () => {
    if (!data) return;
    const rows: (string | number | null)[][] = [
      ["Engage OS overview report", demo ? "DEMO DATA — illustrative only" : ""],
      ["Period", `${data.period.from.slice(0, 10)} to ${data.period.to.slice(0, 10)}`],
      [],
      ["Metric", "Value", "Previous period", "Change", "Availability"],
      ...data.metrics.map((m) => [
        METRIC_INFO[m.key].label,
        formatMetric(m),
        m.previousValue,
        periodChange(m)?.text ?? "",
        m.availability,
      ]),
    ];
    downloadFile(`engage-overview-${range}${demo ? "-demo" : ""}.csv`, toCsv(rows));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {greeting}
            {user ? `, ${user.firstName}` : ""}
            {demo ? <DemoBadge /> : <LiveBadge state={live} />}
          </span>
        }
        description="Here's how your business is performing."
        actions={
          <>
            <Select
              value={range}
              onValueChange={(v) => v && setRange(v as DateRange)}
              items={DATE_RANGES.map((r) => ({ value: r.value, label: r.label }))}
            >
              <SelectTrigger size="sm" className="w-36" aria-label="Date range">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DATE_RANGES.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={businesses.length ? businessId : null}
              onValueChange={(v) => v && setBusinessId(v)}
              items={businesses.map((b) => ({ value: b.id, label: b.name }))}
              disabled={businesses.length === 0}
            >
              <SelectTrigger size="sm" className="w-44" aria-label="Business location">
                <SelectValue placeholder="All locations" />
              </SelectTrigger>
              <SelectContent>
                {businesses.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={exportReport} disabled={!data}>
              <Download /> Export
            </Button>
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href="/dashboard/campaigns/create" />}
            >
              <Plus /> Create campaign
            </Button>
          </>
        }
      />

      {demo && <OnboardingChecklist completed={4} />}

      {error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/dashboard/overview"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : (
        <>
          <section
            aria-label="Key metrics"
            aria-busy={isFetching}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            {isPending || !data
              ? Array.from({ length: 8 }, (_, i) => <CardSkeleton key={i} />)
              : data.metrics.map((m) => <KpiCard key={m.key} metric={m} />)}
          </section>

          <div className="grid gap-3 lg:grid-cols-3">
            {data ? (
              <GrowthChart data={data.growth} className="lg:col-span-2" />
            ) : (
              <CardSkeleton className="h-80 lg:col-span-2" />
            )}
            <AiGrowthCard />
          </div>

          {data ? (
            <>
              <ActiveCampaigns items={data.activeCampaigns} />
              <div className="grid gap-3 lg:grid-cols-2">
                <LiveActivity items={data.activity} />
                <CampaignFunnel stages={data.funnel} />
              </div>
            </>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              <CardSkeleton className="h-64" />
              <CardSkeleton className="h-64" />
            </div>
          )}
        </>
      )}
    </div>
  );
}
