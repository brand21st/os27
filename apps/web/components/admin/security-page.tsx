"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { Download, Info, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatformOrg, useSecurityEvents } from "@/lib/admin/admin-queries";
import { SECURITY_KINDS, type SecurityFilters, type SecurityKind } from "@/lib/admin/contracts";
import { downloadFile, toCsv } from "@/lib/dashboard/format";
import { Pick } from "@/components/dashboard/automations/shared";
import { EmptyState, QueryErrorState } from "@/components/dashboard/states";
import { AdminHeader, SeverityBadge, shortTime } from "./shared";

function OrgChip({ id }: { id: string }) {
  const router = useRouter();
  const org = usePlatformOrg(id);
  return (
    <span className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-muted px-2.5 text-sm">
      {org.data?.name ?? id}
      <button
        type="button"
        aria-label="Show all organisations"
        onClick={() => router.replace("/admin/security")}
        className="rounded text-muted-foreground hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </span>
  );
}

export function SecurityPage() {
  const orgId = useSearchParams().get("org") ?? undefined;
  const [f, setF] = useState<Omit<SecurityFilters, "orgId">>({
    q: "",
    severity: "all",
    kind: "all",
  });
  const filters = useDeferredValue({ ...f, orgId });
  const q = useSecurityEvents(filters);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const exportCsv = () =>
    q.data &&
    downloadFile(
      `security-log-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv([
        ["Time (UTC)", "Severity", "Event", "Summary", "Actor", "Organisation", "IP", "Request id"],
        ...q.data.map((e) => [
          e.at,
          e.severity,
          SECURITY_KINDS[e.kind],
          e.summary,
          e.actor.label,
          e.org?.name ?? "",
          e.ip ?? "",
          e.requestId,
        ]),
      ]),
    );

  return (
    <div className="space-y-5">
      <AdminHeader
        title="Security log"
        description="Sign-ins, permission refusals, API keys, exports and every platform admin action, across all organisations."
        actions={
          <Button size="sm" variant="outline" disabled={!q.data?.length} onClick={exportCsv}>
            <Download /> Download CSV
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search events"
            placeholder="Summary, person, organisation or request id"
            value={f.q}
            onChange={(e) => set("q", e.target.value)}
            className="pl-8"
          />
        </div>
        <Pick
          aria-label="Severity"
          value={f.severity}
          onChange={(v) => set("severity", v)}
          items={[
            { value: "all", label: "All severities" },
            { value: "critical", label: "Critical" },
            { value: "warning", label: "Warning" },
            { value: "info", label: "Info" },
          ]}
        />
        <Pick
          aria-label="Event type"
          value={f.kind}
          onChange={(v) => set("kind", v)}
          items={[
            { value: "all" as const, label: "All events" },
            ...(Object.keys(SECURITY_KINDS) as SecurityKind[]).map((k) => ({
              value: k,
              label: SECURITY_KINDS[k],
            })),
          ]}
          className="min-w-52"
        />
        {orgId && <OrgChip id={orgId} />}
      </div>

      {q.isPending ? (
        <Skeleton className="h-96" />
      ) : q.error ? (
        <QueryErrorState
          error={q.error}
          endpoint="GET /api/v1/admin/security-events"
          onRetry={() => q.refetch()}
          className="py-16"
        />
      ) : q.data.length === 0 ? (
        <EmptyState className="py-16" title="No events match">
          Try a different search or filter.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[60rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-normal">Time (UTC)</th>
                <th className="px-2 py-2 font-normal">Severity</th>
                <th className="px-2 py-2 font-normal">Event</th>
                <th className="px-2 py-2 font-normal">Who</th>
                <th className="px-2 py-2 font-normal">Organisation</th>
                <th className="px-4 py-2 font-normal">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {q.data.slice(0, 200).map((e) => (
                <tr key={e.id} className="align-top">
                  <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                    {shortTime(e.at).replace(" UTC", "")}
                  </td>
                  <td className="px-2 py-2.5">
                    <SeverityBadge severity={e.severity} />
                  </td>
                  <td className="px-2 py-2.5">
                    {e.summary}
                    <span className="block text-xs text-muted-foreground">
                      {SECURITY_KINDS[e.kind]}
                    </span>
                  </td>
                  <td className="px-2 py-2.5">
                    {e.actor.label}
                    {e.actor.kind === "platform_admin" && (
                      <span className="block text-xs text-rose-700 dark:text-rose-300">
                        Platform admin
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2.5">
                    {e.org ? (
                      <Link href={`/admin/organizations/${e.org.id}`} className="hover:underline">
                        {e.org.name}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                    {e.ip ?? "—"}
                    <span className="block">{e.requestId}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" />
        Entries can’t be edited or deleted, including by platform admins. IP addresses are stored
        with the last block removed.
        {q.data && q.data.length > 200 && " Showing the newest 200; download the CSV for all."}
      </p>
    </div>
  );
}
