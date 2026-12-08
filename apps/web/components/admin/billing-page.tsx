"use client";

import Link from "next/link";
import { Info } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatformBilling } from "@/lib/admin/admin-queries";
import { planById } from "@/lib/dashboard/demo-billing";
import { formatDate } from "@/lib/dashboard/format";
import { Panel } from "@/components/dashboard/overview/panels";
import { QueryErrorState } from "@/components/dashboard/states";
import { AdminHeader, Legend, StatTile, TrendChart, inr } from "./shared";

const MRR = [{ key: "mrr", label: "MRR", color: "var(--chart-1)" }];
const MOVES = [
  { key: "newMrr", label: "New", color: "var(--chart-2)" },
  { key: "churnedMrr", label: "Churned", color: "var(--chart-5)" },
];
const month = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
const compactInr = (v: number) =>
  v >= 100_000
    ? `₹${(v / 100_000).toFixed(1)}L`
    : v >= 1000
      ? `₹${Math.round(v / 1000)}k`
      : `₹${v}`;

export function BillingPage() {
  const q = usePlatformBilling();
  const b = q.data;
  return (
    <div className="space-y-5">
      <AdminHeader
        title="Billing"
        description="Recurring revenue, plans and payments across all organisations. Amounts in rupees, before tax."
      />
      {q.isPending ? (
        <Skeleton className="h-96" />
      ) : q.error ? (
        <QueryErrorState
          error={q.error}
          endpoint="GET /api/v1/admin/billing"
          onRetry={() => q.refetch()}
          className="py-16"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatTile label="MRR" value={b!.mrr} previous={b!.mrrPrevious} format={inr} />
            <StatTile label="ARR (MRR × 12)" value={b!.mrr * 12} format={inr} />
            <StatTile label="Paying organisations" value={b!.payingOrgs} />
            <StatTile label="On trial" value={b!.trialing} />
            <StatTile
              label={`Past due · ${b!.pastDue.orgs} org${b!.pastDue.orgs === 1 ? "" : "s"}`}
              value={b!.pastDue.amount}
              format={inr}
              tone={b!.pastDue.amount ? "bad" : undefined}
            />
            <StatTile label="Cancelled · 30 days" value={b!.churned30d} />
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <Panel
              title="MRR · last 12 months"
              className="lg:col-span-2"
              action={<Legend series={MRR} />}
            >
              <TrendChart
                label="Monthly recurring revenue over the last 12 months"
                xKey="label"
                kind="bar"
                series={MRR}
                yFormat={compactInr}
                data={b!.monthly.map((m) => ({ ...m, label: month(m.month) }))}
              />
            </Panel>
            <Panel title="By plan">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-normal">Plan</th>
                    <th className="pb-2 text-right font-normal">Paying</th>
                    <th className="pb-2 text-right font-normal">MRR</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {b!.byPlan.map((p) => (
                    <tr key={p.plan}>
                      <td className="py-2">{planById(p.plan).name}</td>
                      <td className="py-2 text-right tabular-nums">{p.orgs}</td>
                      <td className="py-2 text-right tabular-nums">{inr(p.mrr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <Panel title="New and churned MRR" action={<Legend series={MOVES} />}>
              <TrendChart
                label="New and churned monthly recurring revenue per month"
                xKey="label"
                kind="bar"
                height="h-48"
                series={MOVES}
                yFormat={compactInr}
                data={b!.monthly.map((m) => ({ ...m, label: month(m.month) }))}
              />
            </Panel>
            <Panel title="Failed payments">
              {b!.failedPayments.length === 0 ? (
                <p className="text-sm text-muted-foreground">No failed payments.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {b!.failedPayments.map((f) => (
                    <li key={f.id} className="py-2 first:pt-0 last:pb-0">
                      <span className="flex justify-between gap-2">
                        <Link
                          href={`/admin/organizations/${f.org.id}`}
                          className="font-medium hover:underline"
                        >
                          {f.org.name}
                        </Link>
                        <span className="tabular-nums">{inr(f.amount)}</span>
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {f.reason} · {f.attempts} attempts
                        {f.nextRetryAt && ` · retries ${formatDate(f.nextRetryAt)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Trials ending">
              {b!.trialsEnding.length === 0 ? (
                <p className="text-sm text-muted-foreground">No trials running.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {b!.trialsEnding.map((t) => (
                    <li
                      key={t.org.id}
                      className="flex justify-between gap-2 py-2 first:pt-0 last:pb-0"
                    >
                      <span>
                        <Link
                          href={`/admin/organizations/${t.org.id}`}
                          className="font-medium hover:underline"
                        >
                          {t.org.name}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {planById(t.plan).name} plan
                        </span>
                      </span>
                      <span className="text-right text-xs text-muted-foreground">
                        ends {formatDate(t.endsAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-px size-3.5 shrink-0" />
            Refunds, credits and card retries are handled in the payment provider, which keeps the
            record of every charge. This page reads its figures; it doesn’t move money.
          </p>
        </>
      )}
    </div>
  );
}
