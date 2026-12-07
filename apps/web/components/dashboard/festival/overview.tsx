"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Gift, MapPin, ScanLine, ShieldAlert, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { FestivalActivity, FestivalOverview } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { useFestivalOverview } from "@/lib/dashboard/festival-queries";
import { formatNumber, relativeTime } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { Panel } from "../overview/panels";
import { formatDateTime } from "../settings/audit-shared";
import { CardSkeleton, EmptyState, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import {
  ComingSoonPill,
  FestivalGate,
  FestivalHeader,
  METRIC_LABEL,
  PERIOD_LABEL,
  ScopeSelect,
  useScope,
} from "./shared";

const n = (v: number | null) => (v === null ? "—" : formatNumber(v));

function Metrics({ o }: { o: FestivalOverview }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {o.metrics.map((m) => {
        const info = METRIC_LABEL[m.key];
        return (
          <li key={m.key} className="rounded-lg border bg-card p-4" title={info.help}>
            <p className="text-xs text-muted-foreground">{info.label}</p>
            <p
              className={cn(
                "mt-1 text-2xl font-semibold tabular-nums",
                m.value === null && "text-muted-foreground",
              )}
            >
              {n(m.value)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{m.note ?? PERIOD_LABEL[m.period]}</p>
          </li>
        );
      })}
    </ul>
  );
}

function Merchants({ o }: { o: FestivalOverview }) {
  const { org, setBusinessId } = useWorkspace();
  const selectable = new Set(org?.businesses.map((b) => b.id));
  if (o.merchants.length === 0)
    return (
      <EmptyState className="py-10" title="No merchants yet">
        Add the businesses taking part from Businesses.
      </EmptyState>
    );
  return (
    <div className="-m-4 overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Merchant</TableHead>
            <TableHead className="text-right">Checkpoints</TableHead>
            <TableHead className="text-right">QR scans</TableHead>
            <TableHead className="text-right">Verified visits</TableHead>
            <TableHead className="text-right">Redeemed</TableHead>
            <TableHead className="pr-4 text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {o.merchants.map((m) => (
            <TableRow key={m.businessId} className={cn(o.scope === m.businessId && "bg-primary/5")}>
              <TableCell className="pl-4">
                <Link href={`/dashboard/businesses/${m.businessId}`} className="hover:underline">
                  {m.name}
                </Link>
                <span className="block text-xs text-muted-foreground">
                  {m.locations} location{m.locations === 1 ? "" : "s"}
                  {m.status !== "active" ? ` · ${m.status}` : ""}
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{m.checkpoints}</TableCell>
              <TableCell className="text-right tabular-nums">{n(m.qrScans30d)}</TableCell>
              <TableCell className="text-right tabular-nums">{n(m.verifiedVisits30d)}</TableCell>
              <TableCell className="text-right tabular-nums">{m.rewardsRedeemed}</TableCell>
              <TableCell className="pr-4 text-right">
                {o.scope === m.businessId ? (
                  <Button size="sm" variant="ghost" onClick={() => setBusinessId("all")}>
                    Whole festival
                  </Button>
                ) : selectable.has(m.businessId) ? (
                  <Button size="sm" variant="ghost" onClick={() => setBusinessId(m.businessId)}>
                    View analytics
                  </Button>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="px-4 py-3 text-xs text-muted-foreground">
        QR scans and visits are for the last 30 days. Redeemed counts rewards handed over at the
        merchant’s counters this edition.
      </p>
    </div>
  );
}

function Sponsors({ o }: { o: FestivalOverview }) {
  return (
    <>
      {o.sponsors.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No rewards are marked as sponsored yet. Add a sponsor when you create or edit a reward.
        </p>
      ) : (
        <ul className="divide-y text-sm">
          {o.sponsors.map((s) => (
            <li key={s.sponsor} className="py-2 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{s.sponsor}</span>
                <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {s.claims} claimed · {s.redeemed} used
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {s.rewards.map((r, i) => (
                  <span key={r.id}>
                    {i > 0 && ", "}
                    <Link href={`/dashboard/rewards/${r.id}`} className="hover:underline">
                      {r.name}
                    </Link>
                  </span>
                ))}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs">
        <Link href="/dashboard/sponsors" className="text-muted-foreground hover:underline">
          Sponsor profiles and reports
        </Link>
      </p>
    </>
  );
}

const KIND = {
  checkpoint: { icon: MapPin, verb: "reached" },
  claimed: { icon: Gift, verb: "claimed" },
  redeemed: { icon: Sparkles, verb: "used" },
} as const;

function Activity({ items, now }: { items: FestivalActivity[]; now: number }) {
  if (items.length === 0)
    return <p className="text-sm text-muted-foreground">Nothing has happened here yet.</p>;
  return (
    <ul className="space-y-3 text-sm">
      {items.map((a) => {
        const K = KIND[a.kind];
        return (
          <li key={a.id} className="flex items-start gap-2">
            <K.icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{a.customerLabel}</span> {K.verb} {a.detail}
            </span>
            <span
              className="text-xs whitespace-nowrap text-muted-foreground"
              title={formatDateTime(a.at)}
            >
              {relativeTime(a.at, now)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const MANAGE = [
  { label: "Treasure hunts", href: "/dashboard/treasure-hunts", ready: true },
  { label: "Participating businesses", href: "/dashboard/businesses", ready: true },
  { label: "Rewards and gifts", href: "/dashboard/rewards", ready: true },
  { label: "Campaigns", href: "/dashboard/campaigns", ready: true },
  { label: "Contests", href: "/dashboard/contests", ready: true },
  { label: "Sponsors", href: "/dashboard/sponsors", ready: true },
];

function Overview() {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const { scope, merchant } = useScope();
  const { data, error, isPending, refetch } = useFestivalOverview(scope);

  return (
    <div className="space-y-5">
      <FestivalHeader
        profile={data?.profile}
        title={merchant ? merchant.name : "Festival overview"}
        description={
          merchant
            ? "This merchant’s part in the festival. Some totals are only counted festival-wide."
            : "How the whole festival is doing, across every participating merchant."
        }
        actions={<ScopeSelect />}
      />

      {isPending ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /festivals/:id/overview"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : (
        <>
          {data.openFraudSignals > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
              <span className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                <ShieldAlert className="size-4" />
                {data.openFraudSignals} fraud signal{data.openFraudSignals === 1 ? "" : "s"} waiting
                for review{merchant ? " at this merchant" : ""}.
              </span>
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={<Link href="/dashboard/festival/fraud" />}
              >
                Review <ArrowRight />
              </Button>
            </div>
          )}
          <Metrics o={data} />
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <div className="space-y-3 lg:col-span-2">
              <Panel
                title="Participating merchants"
                action={
                  <Link
                    href="/dashboard/festival/reports"
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    Full report
                  </Link>
                }
              >
                <Merchants o={data} />
              </Panel>
              <Panel
                title="Live activity"
                action={
                  <Link
                    href="/dashboard/festival/map"
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <ScanLine className="size-3" /> Town map
                  </Link>
                }
              >
                <Activity items={data.activity} now={now} />
              </Panel>
            </div>
            <div className="space-y-3">
              <Panel title="Sponsor engagement">
                <Sponsors o={data} />
              </Panel>
              <Panel title="Manage the festival">
                <ul className="space-y-1 text-sm">
                  {MANAGE.map((x) => (
                    <li key={x.href}>
                      <Link
                        href={x.href}
                        className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-muted"
                      >
                        {x.label}
                        {x.ready ? (
                          <ArrowRight className="size-3.5 text-muted-foreground" />
                        ) : (
                          <ComingSoonPill />
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </Panel>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function FestivalOverviewPage() {
  return (
    <FestivalGate>
      <Overview />
    </FestivalGate>
  );
}
