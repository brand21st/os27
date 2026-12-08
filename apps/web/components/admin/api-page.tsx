"use client";

import Link from "next/link";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useApiMonitoring } from "@/lib/admin/admin-queries";
import { formatNumber } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/dashboard/overview/panels";
import { QueryErrorState } from "@/components/dashboard/states";
import { AdminHeader, Legend, Segmented, StatTile, TrendChart, pct, shortTime } from "./shared";

const TRAFFIC = [
  { key: "requests", label: "Requests", color: "var(--chart-1)" },
  { key: "errors", label: "Errors (5xx and 4xx)", color: "var(--chart-5)" },
];
const LATENCY = [{ key: "p95Ms", label: "95th percentile, ms", color: "var(--chart-3)" }];

const axisLabel = (at: string, win: "24h" | "7d") =>
  new Date(at).toLocaleString("en-IN", {
    timeZone: "UTC",
    hour12: false,
    ...(win === "24h"
      ? { hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short", hour: "2-digit" }),
  });

export function ApiPage() {
  const [win, setWin] = useState<"24h" | "7d">("24h");
  const q = useApiMonitoring(win);
  const a = q.data;

  return (
    <div className="space-y-5">
      <AdminHeader
        title="API monitoring"
        description="Traffic, errors and latency for the Engage OS API, by endpoint and by client. Times in UTC."
        actions={
          <Segmented
            label="Window"
            value={win}
            onChange={setWin}
            items={[
              { value: "24h", label: "24 hours" },
              { value: "7d", label: "7 days" },
            ]}
          />
        }
      />
      {q.isPending ? (
        <Skeleton className="h-96" />
      ) : q.error ? (
        <QueryErrorState
          error={q.error}
          endpoint="GET /api/v1/admin/api-monitoring"
          onRetry={() => q.refetch()}
          className="py-16"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatTile label="Requests" value={a!.totals.requests} />
            <StatTile
              label="Error rate"
              value={a!.totals.errorRate}
              format={(n) => pct(n, 2)}
              tone={a!.totals.errorRate > 0.01 ? "bad" : undefined}
            />
            <StatTile label="Median latency" value={a!.totals.p50Ms} format={(n) => `${n} ms`} />
            <StatTile
              label="95th percentile latency"
              value={a!.totals.p95Ms}
              format={(n) => `${n} ms`}
              tone={a!.totals.p95Ms > 500 ? "warn" : undefined}
            />
            <StatTile
              label="Rate-limited requests"
              value={a!.totals.rateLimited}
              note="Requests refused with 429 because a client went over its limit."
            />
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-2">
            <Panel title="Traffic" action={<Legend series={TRAFFIC} />}>
              <TrendChart
                label="API requests and errors over time"
                xKey="label"
                kind="bar"
                series={TRAFFIC}
                data={a!.series.map((x) => ({ ...x, label: axisLabel(x.at, win) }))}
              />
            </Panel>
            <Panel title="Latency" action={<Legend series={LATENCY} />}>
              <TrendChart
                label="95th percentile API latency over time"
                xKey="label"
                series={LATENCY}
                yFormat={(v) => `${Math.round(v)}`}
                data={a!.series.map((x) => ({ ...x, label: axisLabel(x.at, win) }))}
              />
            </Panel>
          </div>
          <Panel title="Busiest endpoints">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-normal">Endpoint</th>
                    <th className="pb-2 text-right font-normal">Requests</th>
                    <th className="pb-2 text-right font-normal">Error rate</th>
                    <th className="pb-2 text-right font-normal">p95</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {[...a!.endpoints]
                    .sort((x, y) => y.requests - x.requests)
                    .map((e) => (
                      <tr key={`${e.method} ${e.path}`}>
                        <td className="py-2 font-mono text-xs">
                          <span className="mr-2 inline-block w-12 text-muted-foreground">
                            {e.method}
                          </span>
                          {e.path}
                        </td>
                        <td className="py-2 text-right tabular-nums">{formatNumber(e.requests)}</td>
                        <td
                          className={cn(
                            "py-2 text-right tabular-nums",
                            e.errorRate > 0.02 && "font-medium text-rose-700 dark:text-rose-300",
                          )}
                        >
                          {pct(e.errorRate, 1)}
                        </td>
                        <td
                          className={cn(
                            "py-2 text-right tabular-nums",
                            e.p95Ms > 500 && "text-amber-800 dark:text-amber-300",
                          )}
                        >
                          {e.p95Ms} ms
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <div className="grid items-start gap-3 lg:grid-cols-2">
            <Panel title="Most common errors">
              <ul className="divide-y text-sm">
                {a!.errors.map((e) => (
                  <li
                    key={e.code}
                    className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <span>
                      <span className="font-mono text-xs">
                        {e.status} {e.code}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {e.example} · last {shortTime(e.lastAt)}
                      </span>
                    </span>
                    <span className="tabular-nums">{formatNumber(e.count)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="API clients">
              <ul className="divide-y text-sm">
                {a!.clients.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <span className="min-w-0">
                      <Link href={`/admin/organizations/${c.org.id}`} className="hover:underline">
                        {c.org.name}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {c.label} · <span className="font-mono">{c.keyPrefix}</span> · seen{" "}
                        {shortTime(c.lastSeenAt)}
                      </span>
                    </span>
                    <span className="text-right text-xs text-muted-foreground">
                      <span className="block text-sm text-foreground tabular-nums">
                        {formatNumber(c.requests)}
                      </span>
                      {c.rateLimited > 100 ? (
                        <span className="font-medium text-rose-700 dark:text-rose-300">
                          {formatNumber(c.rateLimited)} limited
                        </span>
                      ) : (
                        `${c.rateLimited} limited`
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
                Only the start of each key is shown. Keys are stored hashed and can’t be read back.
              </p>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
