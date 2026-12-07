"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { SponsorStatus } from "@/lib/dashboard/contracts";
import { formatDate } from "@/lib/dashboard/format";
import { useSponsors } from "@/lib/dashboard/sponsor-queries";
import { EmptyState, QueryErrorState } from "../states";
import { SponsorStatusBadge, SponsorsHeader, rupees } from "./shared";

type Filter = SponsorStatus | "all";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "prospect", label: "Prospects" },
  { value: "ended", label: "Ended" },
];

export function SponsorsPage() {
  const can = useCanWrite("sponsors");
  const [filter, setFilter] = useState<Filter>("all");
  const { data, error, isPending, refetch } = useSponsors();
  const all = data ?? [];
  const shown = all.filter((s) => filter === "all" || s.status === filter);
  const active = all.filter((s) => s.status === "active");

  const create = can.allowed ? (
    <Button size="sm" nativeButton={false} render={<Link href="/dashboard/sponsors/new" />}>
      <Plus /> Add sponsor
    </Button>
  ) : (
    <Button size="sm" disabled title={can.reason}>
      <Plus /> Add sponsor
    </Button>
  );

  return (
    <div className="space-y-5">
      <SponsorsHeader
        title="Sponsors"
        description="Partners, what they paid for, and what it achieved. Sponsors only ever see combined figures, never individual customers."
        actions={create}
      />
      {data && all.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              ["Active sponsors", String(active.length)],
              [
                "Contracted (active)",
                rupees(active.reduce((a, s) => a + (s.contractValue ?? 0), 0)),
              ],
              [
                "Contributed to campaigns",
                rupees(
                  active.reduce((a, s) => a + s.contributions.reduce((b, c) => b + c.amount, 0), 0),
                ),
              ],
              ["Funded rewards", String(all.reduce((a, s) => a + s.rewards.length, 0))],
            ] as const
          ).map(([label, v]) => (
            <div key={label} className="rounded-lg border bg-card p-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            {FILTERS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/sponsors"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={all.length ? "No sponsors here" : "No sponsors yet"}
          actions={
            all.length ? (
              <Button size="sm" variant="outline" onClick={() => setFilter("all")}>
                Show all
              </Button>
            ) : (
              create
            )
          }
        >
          {all.length
            ? "Try another tab."
            : "Add the businesses and brands that back your campaigns, then share a report of combined results with them."}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[44rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-normal">Sponsor</th>
                <th className="px-2 py-2 font-normal">Package</th>
                <th className="px-2 py-2 text-right font-normal">Contract</th>
                <th className="px-2 py-2 font-normal">Dates</th>
                <th className="px-2 py-2 text-right font-normal">Placements</th>
                <th className="px-4 py-2 text-right font-normal">Funded rewards</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((s) => (
                <tr key={s.id} className="hover:bg-muted/40">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/dashboard/sponsors/${s.id}`}
                      className="font-medium hover:underline"
                    >
                      {s.name}
                    </Link>
                    <span className="ml-2">
                      <SponsorStatusBadge status={s.status} />
                    </span>
                    {s.contact.name && (
                      <span className="block text-xs text-muted-foreground">{s.contact.name}</span>
                    )}
                  </td>
                  <td className="px-2 py-2.5">{s.package?.name ?? "—"}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {s.contractValue === null ? "—" : rupees(s.contractValue)}
                  </td>
                  <td className="px-2 py-2.5 text-xs whitespace-nowrap text-muted-foreground">
                    {s.startsAt
                      ? `${formatDate(s.startsAt)} – ${s.endsAt ? formatDate(s.endsAt) : "open"}`
                      : "Not agreed"}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{s.placements.length}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{s.rewards.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
