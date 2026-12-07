"use client";

import { useDeferredValue, useState } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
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
import type { LedgerReason } from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { useLedger } from "@/lib/dashboard/reward-queries";
import { EmptyState, QueryErrorState } from "../states";
import { FilterSelect, LEDGER_REASONS, Pager, asItems, formatDateTime } from "./shared";

const REASON_ITEMS = [{ value: "all", label: "All reasons" }, ...asItems(LEDGER_REASONS)];

export function LedgerTab() {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [reason, setReason] = useState<LedgerReason | "all">("all");
  const [page, setPage] = useState(1);
  const { data, error, isPending, isPlaceholderData, refetch } = useLedger({ q, reason, page });
  const filtered = !!q || reason !== "all";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-60">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Customer, ID or source"
            aria-label="Search the ledger"
            className="h-8 pl-7"
          />
        </div>
        <FilterSelect
          label="Reason"
          value={reason}
          onChange={(v) => {
            setReason(v as LedgerReason | "all");
            setPage(1);
          }}
          items={REASON_ITEMS}
        />
      </div>
      {isPending ? (
        <div className="space-y-2 rounded-lg border bg-card p-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/points/ledger"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.items.length === 0 ? (
        <EmptyState
          className="py-12"
          title={filtered ? "No entries match" : "No points movements yet"}
        >
          {filtered
            ? "Try another reason or search."
            : "Every point earned, spent or refunded is recorded here."}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          <div
            className={cn(
              "overflow-x-auto rounded-lg border bg-card transition-opacity",
              isPlaceholderData && "opacity-60",
            )}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">When</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead className="text-right">Change</TableHead>
                  <TableHead className="pr-4 text-right">Balance after</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="pl-4 whitespace-nowrap">
                      {formatDateTime(e.createdAt)}
                    </TableCell>
                    <TableCell>
                      <button
                        type="button"
                        className="block text-left font-medium hover:underline"
                        title="Show only this customer’s entries"
                        onClick={() => {
                          setQuery(e.customer.id);
                          setPage(1);
                        }}
                      >
                        {e.customer.label}
                      </button>
                      <span className="block font-mono text-xs text-muted-foreground">
                        {e.customer.id}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{LEDGER_REASONS[e.reason]}</TableCell>
                    <TableCell className="max-w-72">
                      <span className="block truncate text-sm" title={e.source}>
                        {e.source}
                      </span>
                    </TableCell>
                    <TableCell
                      className={cn(
                        "text-right font-medium tabular",
                        e.delta > 0 && "text-emerald-700 dark:text-emerald-400",
                      )}
                    >
                      {e.delta > 0 ? "+" : "−"}
                      {formatNumber(Math.abs(e.delta))}
                    </TableCell>
                    <TableCell className="pr-4 text-right tabular">
                      {formatNumber(e.balanceAfter)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager page={page} total={data.total} noun={["entry", "entries"]} onPage={setPage} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        The ledger is append-only. A correction is a new entry; existing entries are never edited or
        deleted.
      </p>
    </div>
  );
}
