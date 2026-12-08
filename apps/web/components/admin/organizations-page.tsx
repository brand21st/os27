"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatformOrgs } from "@/lib/admin/admin-queries";
import type { PlatformOrgFilters } from "@/lib/admin/contracts";
import { planById } from "@/lib/dashboard/demo-billing";
import { formatNumber, relativeTime } from "@/lib/dashboard/format";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { cn } from "@/lib/utils";
import { Pick } from "@/components/dashboard/automations/shared";
import { EmptyState, QueryErrorState } from "@/components/dashboard/states";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { AdminHeader, OrgStatusBadge, inr } from "./shared";

const START: PlatformOrgFilters = {
  q: "",
  status: "all",
  plan: "all",
  type: "all",
  flagged: false,
};

export function OrganizationsPage() {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const [f, setF] = useState<PlatformOrgFilters>(START);
  const filters = useDeferredValue(f);
  const q = usePlatformOrgs(filters);
  const set = <K extends keyof PlatformOrgFilters>(k: K, v: PlatformOrgFilters[K]) =>
    setF((x) => ({ ...x, [k]: v }));
  const filtered = JSON.stringify(f) !== JSON.stringify(START);

  return (
    <div className="space-y-5">
      <AdminHeader
        title="Organisations"
        description="Every tenant on the platform, its plan, billing state and activity."
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search organisations"
            placeholder="Name, city, owner or id"
            value={f.q}
            onChange={(e) => set("q", e.target.value)}
            className="pl-8"
          />
        </div>
        <Pick
          aria-label="Status"
          value={f.status}
          onChange={(v) => set("status", v)}
          items={[
            { value: "all", label: "All statuses" },
            { value: "active", label: "Active" },
            { value: "trial", label: "Trial" },
            { value: "suspended", label: "Suspended" },
          ]}
        />
        <Pick
          aria-label="Plan"
          value={f.plan}
          onChange={(v) => set("plan", v)}
          items={[
            { value: "all", label: "All plans" },
            { value: "starter", label: "Starter" },
            { value: "growth", label: "Growth" },
            { value: "scale", label: "Scale" },
          ]}
        />
        <Pick
          aria-label="Type"
          value={f.type}
          onChange={(v) => set("type", v)}
          items={[
            { value: "all", label: "All types" },
            { value: "business", label: "Businesses" },
            { value: "festival", label: "Festivals" },
          ]}
        />
        <button
          type="button"
          aria-pressed={f.flagged}
          onClick={() => set("flagged", !f.flagged)}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm",
            f.flagged
              ? "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200"
              : "text-muted-foreground hover:bg-muted",
          )}
        >
          <AlertTriangle className="size-3.5" /> Needs attention
        </button>
      </div>

      {q.isPending ? (
        <Skeleton className="h-96" />
      ) : q.error ? (
        <QueryErrorState
          error={q.error}
          endpoint="GET /api/v1/admin/organizations"
          onRetry={() => q.refetch()}
          className="py-16"
        />
      ) : q.data.length === 0 ? (
        <EmptyState className="py-16" title="No organisations match">
          {filtered ? "Try fewer filters." : "Organisations appear here when they sign up."}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-normal">Organisation</th>
                <th className="px-2 py-2 font-normal">Plan</th>
                <th className="px-2 py-2 font-normal">Status</th>
                <th className="px-2 py-2 text-right font-normal">MRR</th>
                <th className="px-2 py-2 text-right font-normal">Customers</th>
                <th className="px-2 py-2 text-right font-normal">Scans · 30d</th>
                <th className="px-4 py-2 font-normal">Last active</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {q.data.map((o) => (
                <tr key={o.id} className="hover:bg-muted/40">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/admin/organizations/${o.id}`}
                      className="font-medium hover:underline"
                    >
                      {o.name}
                    </Link>
                    {o.flags.length > 0 && (
                      <AlertTriangle
                        className="ml-1.5 inline size-3.5 text-amber-600"
                        aria-label={o.flags.map((x) => x.note).join(" ")}
                      />
                    )}
                    <span className="block text-xs text-muted-foreground">
                      {o.type === "festival" ? "Festival" : "Business"} · {o.city}
                    </span>
                  </td>
                  <td className="px-2 py-2.5">{planById(o.plan).name}</td>
                  <td className="px-2 py-2.5">
                    <OrgStatusBadge status={o.status} />
                    {o.billing === "past_due" && (
                      <span className="ml-1.5 text-xs text-rose-700 dark:text-rose-300">
                        Past due
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {o.mrr ? inr(o.mrr) : "—"}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {formatNumber(o.counts.customers)}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {formatNumber(o.usage.scans)}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                    {relativeTime(o.lastActiveAt, now)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && (
        <p className="text-xs text-muted-foreground">
          {q.data.length} organisation{q.data.length === 1 ? "" : "s"}
          {filtered ? " match" : ""}.
        </p>
      )}
    </div>
  );
}
