"use client";

import { CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useSystemHealth } from "@/lib/admin/admin-queries";
import type { SystemHealth } from "@/lib/admin/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/dashboard/overview/panels";
import { QueryErrorState } from "@/components/dashboard/states";
import { AdminHeader, SERVICE_STATE, UsageBar, shortTime } from "./shared";

const waitText = (sec: number) =>
  sec === 0 ? "—" : sec < 60 ? `${sec}s` : `${Math.round(sec / 60)} min`;

function Overall({ h }: { h: SystemHealth }) {
  const down = h.services.filter((s) => s.state === "down");
  const degraded = h.services.filter((s) => s.state === "degraded");
  const [Icon, tone, text] = down.length
    ? [
        XCircle,
        "border-rose-500/40 bg-rose-500/5 text-rose-800 dark:text-rose-200",
        `${down.map((s) => s.name).join(", ")} down`,
      ]
    : degraded.length
      ? [
          AlertTriangle,
          "border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-100",
          `${degraded.map((s) => s.name).join(", ")} degraded; everything else is operational`,
        ]
      : [
          CheckCircle2,
          "border-emerald-500/40 bg-emerald-500/5 text-emerald-800 dark:text-emerald-200",
          "All systems operational",
        ];
  return (
    <div
      role="status"
      className={cn("flex items-center gap-2 rounded-lg border p-3 text-sm font-medium", tone)}
    >
      <Icon className="size-4 shrink-0" /> {text}
      <span className="ml-auto text-xs font-normal opacity-80">
        Checked {shortTime(h.checkedAt)}
      </span>
    </div>
  );
}

export function SystemHealthPage() {
  const q = useSystemHealth();
  const h = q.data;
  return (
    <div className="space-y-5">
      <AdminHeader
        title="System health"
        description="Services, background queues and the database. Refreshes every 30 seconds with a live API."
      />
      {q.isPending ? (
        <Skeleton className="h-96" />
      ) : q.error ? (
        <QueryErrorState
          error={q.error}
          endpoint="GET /api/v1/admin/health"
          onRetry={() => q.refetch()}
          className="py-16"
        />
      ) : (
        <>
          <Overall h={h!} />
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <Panel title="Services" className="lg:col-span-2">
              <ul className="divide-y text-sm">
                {h!.services.map((s) => {
                  const st = SERVICE_STATE[s.state];
                  return (
                    <li
                      key={s.id}
                      className="grid gap-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[1fr_7rem_6rem_7rem] sm:items-center"
                    >
                      <span>
                        <span className="font-medium">{s.name}</span>
                        <span className="block text-xs text-muted-foreground">{s.description}</span>
                        {s.note && (
                          <span className="mt-1 block text-xs text-amber-800 dark:text-amber-300">
                            {s.note}
                          </span>
                        )}
                      </span>
                      <span
                        className={cn("flex items-center gap-1.5 text-xs font-medium", st.text)}
                      >
                        <span className={cn("size-2 rounded-full", st.dot)} aria-hidden />{" "}
                        {st.label}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums sm:text-right">
                        {s.latencyMs === null ? "—" : `${formatNumber(s.latencyMs)} ms`}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums sm:text-right">
                        {s.uptime30d.toFixed(2)}% · 30d
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Panel>
            <Panel title="Database">
              <dl className="space-y-3 text-sm">
                <div>
                  <div className="mb-1 flex justify-between">
                    <dt>Connections</dt>
                    <dd className="text-muted-foreground tabular-nums">
                      {h!.database.connectionsUsed} of {h!.database.connectionsMax}
                    </dd>
                  </div>
                  <UsageBar
                    used={h!.database.connectionsUsed}
                    max={h!.database.connectionsMax}
                    label="Database connections in use"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between">
                    <dt>Storage</dt>
                    <dd className="text-muted-foreground tabular-nums">
                      {h!.database.storageGb} of {h!.database.storageMaxGb} GB
                    </dd>
                  </div>
                  <UsageBar
                    used={h!.database.storageGb}
                    max={h!.database.storageMaxGb}
                    label="Database storage used"
                  />
                </div>
                <div className="flex justify-between">
                  <dt>Slow queries · 24h</dt>
                  <dd className="tabular-nums">{h!.database.slowQueries24h}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Last backup</dt>
                  <dd>{shortTime(h!.database.lastBackupAt)}</dd>
                </div>
              </dl>
            </Panel>
          </div>
          <Panel title="Background queues">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-normal">Queue</th>
                    <th className="pb-2 text-right font-normal">Waiting</th>
                    <th className="pb-2 text-right font-normal">Running</th>
                    <th className="pb-2 text-right font-normal">Failed · 24h</th>
                    <th className="pb-2 text-right font-normal">Oldest wait</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {h!.queues.map((x) => (
                    <tr key={x.name}>
                      <td className="py-2">
                        <span className="font-mono text-xs">{x.name}</span>
                        <span className="block text-xs text-muted-foreground">{x.description}</span>
                      </td>
                      <td className="py-2 text-right tabular-nums">{formatNumber(x.waiting)}</td>
                      <td className="py-2 text-right tabular-nums">{x.active}</td>
                      <td
                        className={cn(
                          "py-2 text-right tabular-nums",
                          x.failed24h > 10 && "text-rose-700 dark:text-rose-300",
                        )}
                      >
                        {x.failed24h}
                      </td>
                      <td
                        className={cn(
                          "py-2 text-right tabular-nums",
                          x.oldestWaitSec > 300 && "font-medium text-amber-800 dark:text-amber-300",
                        )}
                      >
                        {waitText(x.oldestWaitSec)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="Incidents">
            <ul className="space-y-4 text-sm">
              {h!.incidents.map((i) => (
                <li key={i.id}>
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{i.title}</span>
                    <span
                      className={cn(
                        "rounded border px-1.5 text-xs",
                        i.impact === "major"
                          ? "border-rose-500/40 text-rose-700 dark:text-rose-300"
                          : "border-amber-500/40 text-amber-800 dark:text-amber-300",
                      )}
                    >
                      {i.impact === "major" ? "Major" : "Minor"}
                    </span>
                    <span className="text-xs text-muted-foreground capitalize">
                      {i.status}
                      {i.resolvedAt ? ` · ${shortTime(i.resolvedAt)}` : ""}
                    </span>
                  </p>
                  <ol className="mt-1.5 space-y-1 border-l pl-3">
                    {i.updates.map((u) => (
                      <li key={u.at} className="text-muted-foreground">
                        <span className="text-xs">{shortTime(u.at)}</span> · {u.text}
                      </li>
                    ))}
                  </ol>
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </div>
  );
}
