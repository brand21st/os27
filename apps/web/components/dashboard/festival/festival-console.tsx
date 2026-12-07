"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MonitorSmartphone, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, apiFetch, shouldRetry } from "@/lib/dashboard/api";
import { formatNumber, relativeTime } from "@/lib/dashboard/format";
import { useLiveStats } from "@/lib/dashboard/live";
import { LiveBadge } from "../live-badge";
import { CardSkeleton, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";

type Range = "7d" | "30d" | "90d";

interface Totals {
  newCustomers: number;
  joined: number;
  engagements: number;
  verified: number;
  pointsEarned: number;
  pointsSpent: number;
  rewardsClaimed: number;
  rewardsRedeemed: number;
}
interface AnalyticsOverview {
  totals: Totals;
}
interface Checkpoint {
  id: string;
  name: string;
  status: string;
  campaign: { id: string; name: string; status: string };
  location: { id: string; name: string };
  business: { id: string; name: string };
  verifiedVisits: number;
}
type Suppressed = number | null;
interface SponsorReport {
  minimumCount: number;
  totals: {
    joined: Suppressed;
    engagements: Suppressed;
    verified: Suppressed;
    rewardsRedeemed: Suppressed;
  };
}
interface FailedJob {
  id: string;
  consumer: string;
  topic: string | null;
  error: string;
  attempts: number;
  failedAt: string;
}

const KPIS: { key: keyof Totals; label: string }[] = [
  { key: "joined", label: "Passports joined" },
  { key: "verified", label: "Stamps collected" },
  { key: "rewardsClaimed", label: "Rewards claimed" },
  { key: "rewardsRedeemed", label: "Rewards handed over" },
];

const SPONSOR_ROWS = [
  ["joined", "Joined"],
  ["engagements", "Engagements"],
  ["verified", "Stamps"],
  ["rewardsRedeemed", "Rewards handed over"],
] as const;

const RANGES: { value: Range; label: string }[] = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
];

/** `/dashboard/festival`: the organiser's live view of the festival. */
export function FestivalConsole() {
  const { org, demo } = useWorkspace();
  const orgId = demo ? null : (org?.id ?? null);
  const [range, setRange] = useState<Range>("7d");

  const overview = useQuery({
    queryKey: ["festival", "overview", orgId, range],
    enabled: !!orgId,
    queryFn: () => apiFetch<AnalyticsOverview>("/analytics/overview", { query: { range } }),
    retry: shouldRetry,
  });
  const checkpoints = useQuery({
    queryKey: ["festival", "checkpoints", orgId],
    enabled: !!orgId,
    queryFn: () => apiFetch<{ items: Checkpoint[] }>("/checkpoints"),
    retry: shouldRetry,
  });
  const sponsor = useQuery({
    queryKey: ["festival", "sponsor", orgId, range],
    enabled: !!orgId,
    queryFn: () => apiFetch<SponsorReport>("/analytics/sponsor-report", { query: { range } }),
    retry: shouldRetry,
  });
  const live = useLiveStats(orgId, [["festival"], ["overview"]]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Festival workspace" />
        <EmptyState title="The festival workspace shows live data only">
          Exit demo mode and sign in to an organisation with a festival passport, or set up the
          Bathery Fest sample from a new organisation.
        </EmptyState>
      </div>
    );
  }

  const stalls = [...(checkpoints.data?.items ?? [])].sort(
    (a, b) => b.verifiedVisits - a.verifiedVisits,
  );
  const busiest = stalls[0]?.verifiedVisits ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {org?.name ?? "Festival workspace"} <LiveBadge state={live} />
          </span>
        }
        description="Passport sign-ups, stamps by stall, and what sponsors will see."
        actions={
          <>
            <div role="group" aria-label="Date range" className="flex rounded-md border p-0.5">
              {RANGES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  aria-pressed={range === r.value}
                  onClick={() => setRange(r.value)}
                  className="rounded px-2 py-1 text-xs font-medium text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
                >
                  {r.label}
                </button>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href="/staff" />}
            >
              <MonitorSmartphone /> Open stall screen
            </Button>
          </>
        }
      />

      {overview.isError ? (
        <QueryErrorState error={overview.error} onRetry={() => overview.refetch()} />
      ) : (
        <section aria-label="Festival totals" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {overview.data
            ? KPIS.map((k) => (
                <div key={k.key} className="rounded-lg border bg-card p-4">
                  <p className="text-sm text-muted-foreground">{k.label}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {formatNumber(overview.data.totals[k.key])}
                  </p>
                </div>
              ))
            : KPIS.map((k) => <CardSkeleton key={k.key} />)}
        </section>
      )}

      <div className="grid gap-3 lg:grid-cols-3">
        <section aria-labelledby="stalls" className="rounded-lg border bg-card lg:col-span-2">
          <div className="border-b px-4 py-3">
            <h2 id="stalls" className="text-sm font-medium">
              Stamps by stall
            </h2>
            <p className="text-xs text-muted-foreground">All-time stamps at each checkpoint.</p>
          </div>
          {checkpoints.isError ? (
            <QueryErrorState error={checkpoints.error} className="m-4" />
          ) : !checkpoints.data ? (
            <CardSkeleton className="m-4 border-0" />
          ) : stalls.length === 0 ? (
            <EmptyState title="No stalls yet" className="m-4">
              Add checkpoints to a passport campaign and they&apos;ll show up here.
            </EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Stall</TableHead>
                  <TableHead>Campaign</TableHead>
                  <TableHead className="w-[40%]">Stamps</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stalls.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <span className="font-medium">{c.business.name}</span>
                      <span className="block text-xs text-muted-foreground">{c.location.name}</span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      <Link
                        href={`/dashboard/campaigns/${c.campaign.id}`}
                        className="hover:underline"
                      >
                        {c.campaign.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{
                              width: `${busiest ? (c.verifiedVisits / busiest) * 100 : 0}%`,
                            }}
                          />
                        </div>
                        <span className="w-10 text-right tabular-nums">{c.verifiedVisits}</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>

        <section aria-labelledby="sponsor" className="rounded-lg border bg-card p-4">
          <h2 id="sponsor" className="text-sm font-medium">
            Sponsor view
          </h2>
          <p className="text-xs text-muted-foreground">
            What sponsors see. Counts under {sponsor.data?.minimumCount ?? 5} are hidden to protect
            visitors.
          </p>
          {sponsor.isError ? (
            <QueryErrorState error={sponsor.error} className="mt-3" />
          ) : (
            <dl className="mt-3 space-y-2 text-sm">
              {SPONSOR_ROWS.map(([key, label]) => {
                const v = sponsor.data?.totals[key];
                return (
                  <div key={key} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="tabular-nums">
                      {!sponsor.data ? "…" : v == null ? "Too few to show" : formatNumber(v)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </section>
      </div>

      <FailedJobs />
    </div>
  );
}

/** Platform operators only: events the worker gave up on. Hidden for everyone else. */
function FailedJobs() {
  const qc = useQueryClient();
  const jobs = useQuery({
    queryKey: ["festival", "failed-jobs"],
    queryFn: () => apiFetch<{ items: FailedJob[] }>("/admin/failed-jobs", { org: null }),
    retry: false,
  });
  const replay = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/admin/failed-jobs/${id}/replay`, { org: null, method: "POST", body: "{}" }),
    onSuccess: () => {
      toast.success("Queued for replay");
      void qc.invalidateQueries({ queryKey: ["festival", "failed-jobs"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Replay failed"),
  });

  if (jobs.error instanceof ApiError && jobs.error.kind === "forbidden") return null;
  if (jobs.isError) return <QueryErrorState error={jobs.error} onRetry={() => jobs.refetch()} />;
  if (!jobs.data) return null;

  return (
    <section aria-labelledby="failed" className="rounded-lg border bg-card">
      <div className="border-b px-4 py-3">
        <h2 id="failed" className="text-sm font-medium">
          Failed background jobs
        </h2>
        <p className="text-xs text-muted-foreground">
          Events the worker couldn&apos;t process after retrying. Replay once the cause is fixed.
        </p>
      </div>
      {jobs.data.items.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing has failed.</p>
      ) : (
        <ul className="divide-y">
          {jobs.data.items.map((j) => (
            <li key={j.id} className="flex items-start gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {j.consumer}
                  {j.topic ? <span className="text-muted-foreground"> on {j.topic}</span> : null}
                </p>
                <p className="truncate text-xs text-muted-foreground" title={j.error}>
                  {j.error}
                </p>
                <p className="text-xs text-muted-foreground">
                  {j.attempts} attempts, {relativeTime(j.failedAt)}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={replay.isPending}
                onClick={() => replay.mutate(j.id)}
              >
                <RotateCw /> Replay
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
