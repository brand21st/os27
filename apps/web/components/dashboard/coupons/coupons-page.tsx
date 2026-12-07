"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { Plus, Search, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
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
import type { CouponKind, CouponStatus, CouponSummary } from "@/lib/dashboard/contracts";
import { useCoupons } from "@/lib/dashboard/coupon-queries";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { FilterSelect } from "../rewards/shared";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { CreateCouponSheet } from "./coupon-form";
import { CouponStatusBadge, discountText, kindText, scopeText, usage } from "./shared";

const STATUS_ITEMS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "ended", label: "Ended" },
];
const KIND_ITEMS = [
  { value: "all", label: "All kinds" },
  { value: "single_use", label: "Single-use codes" },
  { value: "shared", label: "Shared code" },
  { value: "reward", label: "From a reward" },
];

function Totals({ items }: { items: CouponSummary[] }) {
  const sum = (f: (c: CouponSummary) => number) => items.reduce((a, c) => a + f(c), 0);
  const singleIssued = sum((c) => (c.kind === "single_use" ? c.stats.issued : 0));
  const singleRedeemed = sum((c) => (c.kind === "single_use" ? c.stats.redeemed : 0));
  const stats = [
    {
      label: "Active coupons",
      value: formatNumber(items.filter((c) => c.status === "active").length),
      sub: `of ${formatNumber(items.length)} shown`,
    },
    {
      label: "Single-use codes issued",
      value: formatNumber(singleIssued),
      sub: "Including ones from rewards",
    },
    {
      label: "Redemptions",
      value: formatNumber(sum((c) => c.stats.redeemed)),
      sub: "All codes, all time",
    },
    {
      label: "Single-use redemption rate",
      value: singleIssued ? `${Math.round((singleRedeemed / singleIssued) * 100)}%` : "—",
      sub: "Redeemed ÷ issued",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {stats.map((s) => (
        <div key={s.label} className="rounded-lg border bg-card p-3">
          <p className="text-xs text-muted-foreground">{s.label}</p>
          <p className="mt-1 text-xl font-semibold tabular">{s.value}</p>
          <p className="text-xs text-muted-foreground">{s.sub}</p>
        </div>
      ))}
    </div>
  );
}

export function CouponsPage() {
  const { demo } = useWorkspace();
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [status, setStatus] = useState<CouponStatus | "all">("all");
  const [kind, setKind] = useState<CouponKind | "reward" | "all">("all");
  const [creating, setCreating] = useState(false);
  const { data, error, isPending, isPlaceholderData, refetch } = useCoupons({ q, status, kind });
  const filtered = !!q || status !== "all" || kind !== "all";
  const create = (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus /> Create coupon
    </Button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Coupons {demo && <DemoBadge />}</span>}
        description="Single-use code batches, shared campaign codes and coupons issued by rewards, with every redemption tracked."
        actions={create}
      />
      {data && data.length > 0 && <Totals items={data} />}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-60">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name or code"
            aria-label="Search coupons"
            className="h-8 pl-7"
          />
        </div>
        <FilterSelect
          label="Kind"
          value={kind}
          onChange={(v) => setKind(v as CouponKind | "reward" | "all")}
          items={KIND_ITEMS}
        />
        <FilterSelect
          label="Status"
          value={status}
          onChange={(v) => setStatus(v as CouponStatus | "all")}
          items={STATUS_ITEMS}
          className="w-36"
        />
      </div>

      {isPending ? (
        <div className="space-y-2 rounded-lg border bg-card p-4">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/coupons"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.length === 0 ? (
        <EmptyState
          className="py-16"
          title={filtered ? "No coupons match" : "No coupons yet"}
          actions={
            filtered ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                  setKind("all");
                }}
              >
                Clear filters
              </Button>
            ) : (
              create
            )
          }
        >
          {filtered
            ? "Try another kind, status or search."
            : "Make a batch of single-use codes for flyers, or one shared code for a poster."}
        </EmptyState>
      ) : (
        <div
          className={cn(
            "overflow-x-auto rounded-lg border bg-card transition-opacity",
            isPlaceholderData && "opacity-60",
          )}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Coupon</TableHead>
                <TableHead>Discount</TableHead>
                <TableHead>Where</TableHead>
                <TableHead className="w-52">Redeemed</TableHead>
                <TableHead>Valid until</TableHead>
                <TableHead className="pr-4">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((c) => {
                const u = usage(c);
                return (
                  <TableRow key={c.id}>
                    <TableCell className="pl-4">
                      <Link
                        href={`/dashboard/coupons/${c.id}`}
                        className="block max-w-64 truncate font-medium hover:underline"
                      >
                        {c.name}
                      </Link>
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="font-mono">
                          {c.kind === "shared" ? c.code : `${c.code}-…`}
                        </span>
                        · {kindText(c)}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm">{discountText(c.discount)}</TableCell>
                    <TableCell className="text-sm">{scopeText(c)}</TableCell>
                    <TableCell>
                      {u.rate !== null && (
                        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${Math.min(100, u.rate * 100)}%` }}
                          />
                        </div>
                      )}
                      <span className="mt-1 block text-xs text-muted-foreground tabular">
                        {formatNumber(u.used)}
                        {u.cap !== null
                          ? ` of ${formatNumber(u.cap)} ${c.kind === "shared" ? "uses" : "codes"}`
                          : " uses · no limit"}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm whitespace-nowrap">
                      {c.validUntil ? formatDate(c.validUntil) : "No end date"}
                    </TableCell>
                    <TableCell className="pr-4">
                      <CouponStatusBadge status={c.status} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        Codes are checked by the server at redemption. Each redemption is a unique row written in
        one transaction, so a single-use code can’t be used twice and limits can’t be exceeded.
      </p>
      <CreateCouponSheet open={creating} onOpenChange={setCreating} />
    </div>
  );
}
