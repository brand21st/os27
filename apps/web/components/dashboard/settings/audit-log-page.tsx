"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Search, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AuditCategory, type AuditEntry } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { downloadFile, formatNumber, relativeTime, toCsv } from "@/lib/dashboard/format";
import { useAuditLog } from "@/lib/dashboard/settings-queries";
import { FilterSelect } from "../rewards/shared";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { AuditTarget, CATEGORY_LABEL, formatDateTime } from "./audit-shared";

const PAGE = 25;
const CATEGORY_ITEMS = [
  { value: "all", label: "All areas" },
  ...AuditCategory.options.map((c) => ({ value: c, label: CATEGORY_LABEL[c] })),
];
const RANGE_ITEMS = [
  { value: "all", label: "Any time" },
  { value: "1", label: "Last 24 hours" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
];

export function AuditLogPage() {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const { data, error, isPending, refetch } = useAuditLog();
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim().toLowerCase());
  const [category, setCategory] = useState("all");
  const [actor, setActor] = useState("all");
  const [range, setRange] = useState("all");
  const [page, setPage] = useState(1);

  const entries = data ?? [];
  const actors = [
    { value: "all", label: "Anyone" },
    { value: "system", label: "System" },
    ...[...new Map(entries.filter((e) => e.actor).map((e) => [e.actor!.id, e.actor!.name]))]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([value, label]) => ({ value, label })),
  ];
  const since = range === "all" ? 0 : now - Number(range) * 86_400_000;
  const rows = entries.filter(
    (e) =>
      (category === "all" || e.category === category) &&
      (actor === "all" || (actor === "system" ? !e.actor : e.actor?.id === actor)) &&
      Date.parse(e.at) >= since &&
      (!q ||
        e.summary.toLowerCase().includes(q) ||
        e.action.includes(q) ||
        (e.actor?.name.toLowerCase().includes(q) ?? false) ||
        (e.target?.name.toLowerCase().includes(q) ?? false)),
  );
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * PAGE, current * PAGE);
  const filtered = !!q || category !== "all" || actor !== "all" || range !== "all";
  const set = (fn: (v: string) => void) => (v: string) => {
    fn(v);
    setPage(1);
  };

  const exportCsv = (list: AuditEntry[]) =>
    downloadFile(
      `audit-log-${new Date(now).toISOString().slice(0, 10)}.csv`,
      toCsv([
        [
          "Time (UTC)",
          "Actor",
          "Action",
          "Area",
          "Summary",
          "Target type",
          "Target",
          "IP",
          "Request ID",
        ],
        ...list.map((e) => [
          e.at,
          e.actor?.name ?? "System",
          e.action,
          CATEGORY_LABEL[e.category],
          e.summary,
          e.target?.type ?? "",
          e.target?.name ?? "",
          e.ip ?? "",
          e.requestId ?? "",
        ]),
      ]),
    );

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/settings?tab=security"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Settings
      </Link>
      <PageHeader
        title={<span className="flex items-center gap-2">Audit log {demo && <DemoBadge />}</span>}
        description="Every change to your organisation, who made it and when. Entries can’t be edited or deleted."
        actions={
          <Button
            size="sm"
            variant="outline"
            disabled={rows.length === 0}
            onClick={() => exportCsv(rows)}
          >
            <Download /> Export {filtered ? "filtered" : "all"} as CSV
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search what, who or which record"
            aria-label="Search the audit log"
            className="h-8 pl-7"
          />
        </div>
        <FilterSelect
          label="Area"
          value={category}
          onChange={set(setCategory)}
          items={CATEGORY_ITEMS}
          className="w-52"
        />
        <FilterSelect label="Who" value={actor} onChange={set(setActor)} items={actors} />
        <FilterSelect label="When" value={range} onChange={set(setRange)} items={RANGE_ITEMS} />
      </div>

      {isPending ? (
        <div className="space-y-2 rounded-lg border bg-card p-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/audit-logs"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={filtered ? "Nothing matches" : "Nothing recorded yet"}
          actions={
            filtered && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setCategory("all");
                  setActor("all");
                  setRange("all");
                  setPage(1);
                }}
              >
                Clear filters
              </Button>
            )
          }
        >
          {filtered
            ? "Try a wider time range or another area."
            : "Changes appear here as they happen."}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead className="pr-4">Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="pl-4 align-top whitespace-nowrap">
                      <span className="block text-sm">{relativeTime(e.at, now)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {formatDateTime(e.at)}
                      </span>
                    </TableCell>
                    <TableCell className="align-top text-sm whitespace-nowrap">
                      {e.actor ? (
                        <Link href={`/dashboard/team/${e.actor.id}`} className="hover:underline">
                          {e.actor.name}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">System</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-md align-top">
                      <span className="block text-sm">{e.summary}</span>
                      <span className="block text-xs text-muted-foreground">
                        {CATEGORY_LABEL[e.category]} · <span className="font-mono">{e.action}</span>
                      </span>
                    </TableCell>
                    <TableCell className="align-top text-sm">
                      <AuditTarget target={e.target} />
                    </TableCell>
                    <TableCell className="pr-4 align-top font-mono text-xs whitespace-nowrap text-muted-foreground">
                      {e.ip ?? "—"}
                      {e.requestId && <span className="block">{e.requestId}</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {formatNumber(rows.length)} entr{rows.length === 1 ? "y" : "ies"}
            </span>
            <div className="flex items-center gap-2">
              <span>
                Page {current} of {pages}
              </span>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Previous page"
                disabled={current <= 1}
                onClick={() => setPage(current - 1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Next page"
                disabled={current >= pages}
                onClick={() => setPage(current + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
        </div>
      )}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        Needs the Read the audit log permission (owners and admins). The log is append-only in the
        database; nobody, including owners, can change past entries.
      </p>
    </div>
  );
}
