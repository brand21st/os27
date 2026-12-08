"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatformOrgs, usePlatformUsage } from "@/lib/admin/admin-queries";
import { formatNumber } from "@/lib/dashboard/format";
import { Panel } from "@/components/dashboard/overview/panels";
import { QueryErrorState } from "@/components/dashboard/states";
import { AdminHeader, Legend, Segmented, StatTile, TrendChart, shortDate } from "./shared";

const SERIES = [
  { key: "scans", label: "QR scans", color: "var(--chart-1)" },
  { key: "verifiedActions", label: "Verified actions", color: "var(--chart-3)" },
];

const FLAGGED = { q: "", status: "all", plan: "all", type: "all", flagged: true } as const;

function NeedsAttention() {
  const q = usePlatformOrgs(FLAGGED);
  if (q.isPending) return <Skeleton className="h-32" />;
  if (q.error) return <p className="text-sm text-muted-foreground">Couldn’t load flags.</p>;
  if (q.data.length === 0)
    return <p className="text-sm text-muted-foreground">Nothing needs a look right now.</p>;
  return (
    <ul className="divide-y text-sm">
      {q.data.flatMap((o) =>
        o.flags.map((f) => (
          <li key={`${o.id}-${f.kind}`} className="py-2 first:pt-0 last:pb-0">
            <Link
              href={`/admin/organizations/${o.id}`}
              className="group flex items-start gap-2 hover:text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="font-medium group-hover:underline">{o.name}</span>
                <span className="block text-xs text-muted-foreground">{f.note}</span>
              </span>
              <ChevronRight className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        )),
      )}
    </ul>
  );
}

export function UsagePage() {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const q = usePlatformUsage(days);
  const u = q.data;

  return (
    <div className="space-y-5">
      <AdminHeader
        title="Platform usage"
        description="Activity across every organisation on Engage OS. Totals only; no customer-level data."
        actions={
          <Segmented
            label="Period"
            value={days}
            onChange={setDays}
            items={[
              { value: 7, label: "7 days" },
              { value: 30, label: "30 days" },
              { value: 90, label: "90 days" },
            ]}
          />
        }
      />
      {q.isPending ? (
        <Skeleton className="h-96" />
      ) : q.error ? (
        <QueryErrorState
          error={q.error}
          endpoint="GET /api/v1/admin/usage"
          onRetry={() => q.refetch()}
          className="py-16"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {u!.stats.map((s) => (
              <StatTile
                key={s.key}
                label={s.label}
                value={s.value}
                previous={s.previous}
                note={s.note}
              />
            ))}
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <Panel
              title={`Daily activity · ${shortDate(u!.period.from)} – ${shortDate(u!.period.to)}`}
              className="lg:col-span-2"
              action={<Legend series={SERIES} />}
            >
              <TrendChart
                label="QR scans and verified actions per day across all organisations"
                xKey="label"
                series={SERIES}
                data={u!.daily.map((d) => ({ ...d, label: shortDate(d.date) }))}
              />
            </Panel>
            <Panel title="Needs attention">
              <NeedsAttention />
            </Panel>
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <Panel title="Most active organisations · last 30 days" className="lg:col-span-2">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-normal">Organisation</th>
                    <th className="pb-2 text-right font-normal">QR scans</th>
                    <th className="pb-2 text-right font-normal">Verified actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {u!.topOrgs.map((o) => (
                    <tr key={o.id}>
                      <td className="py-2">
                        <Link href={`/admin/organizations/${o.id}`} className="hover:underline">
                          {o.name}
                        </Link>
                      </td>
                      <td className="py-2 text-right tabular-nums">{formatNumber(o.scans)}</td>
                      <td className="py-2 text-right tabular-nums">
                        {formatNumber(o.verifiedActions)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
            <Panel title="By organisation type">
              <dl className="space-y-3 text-sm">
                {u!.byType.map((t) => (
                  <div key={t.type} className="flex items-center justify-between gap-3">
                    <dt>
                      {t.type === "festival" ? "Festivals" : "Businesses"}
                      <span className="block text-xs text-muted-foreground">
                        {t.orgs} organisations
                      </span>
                    </dt>
                    <dd className="text-right tabular-nums">
                      {formatNumber(t.scans)}
                      <span className="block text-xs text-muted-foreground">scans · 30 days</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
