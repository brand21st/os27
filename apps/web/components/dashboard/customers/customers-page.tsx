"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { ChevronLeft, ChevronRight, Search, ShieldCheck, Users } from "lucide-react";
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
import {
  useCustomers,
  type CustomerListParams,
  type CustomerTotals,
} from "@/lib/dashboard/customer-queries";
import { formatDate, formatNumber, relativeTime } from "@/lib/dashboard/format";
import { useLoyaltyProgram } from "@/lib/dashboard/loyalty-queries";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { FilterSelect } from "../rewards/shared";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { ActivityBadge, ConsentIcons, TierBadge } from "./shared";

const ACTIVITY_ITEMS = [
  { value: "all", label: "Any activity" },
  { value: "new", label: "New (first seen in 7 days)" },
  { value: "active", label: "Active" },
  { value: "lapsed", label: "Lapsed (21+ days quiet)" },
];
const CONSENT_ITEMS = [
  { value: "all", label: "Any consent" },
  { value: "reachable", label: "Opted in to offers" },
  { value: "unreachable", label: "No marketing consent" },
];
const SORT_ITEMS = [
  { value: "recent", label: "Recently active" },
  { value: "joined", label: "Newest first" },
  { value: "balance", label: "Most points" },
  { value: "earned", label: "Most earned" },
];

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

function Totals({ t }: { t: CustomerTotals }) {
  const stats = [
    { label: "Customers", value: formatNumber(t.customers), sub: "Seen in any campaign" },
    {
      label: "Loyalty members",
      value: formatNumber(t.members),
      sub: `${pct(t.members, t.customers)} have a points balance`,
    },
    {
      label: "New this week",
      value: formatNumber(t.newThisWeek),
      sub: `${pct(t.newThisWeek, t.customers)} first seen in 7 days`,
    },
    {
      label: "Reachable",
      value: formatNumber(t.reachable),
      sub: `${pct(t.reachable, t.customers)} opted in to offers`,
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

const INITIAL: CustomerListParams = {
  q: "",
  activity: "all",
  tier: "all",
  consent: "all",
  sort: "recent",
  page: 1,
};

export function CustomersPage() {
  const { demo } = useWorkspace();
  // Demo data is pinned to its own "today"; live data uses the clock at page load.
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [f, setF] = useState(INITIAL);
  const params = { ...f, q };
  const { data, error, isPending, isPlaceholderData, refetch } = useCustomers(params);
  const program = useLoyaltyProgram();
  const set = <K extends keyof CustomerListParams>(k: K, v: CustomerListParams[K]) =>
    setF((p) => ({ ...p, [k]: v, page: k === "page" ? (v as number) : 1 }));
  const filtered = !!q || f.activity !== "all" || f.tier !== "all" || f.consent !== "all";
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const tierItems = [
    { value: "all", label: "Any tier" },
    ...(program.data?.tiers ?? []).map((t) => ({ value: t.id, label: t.name })),
    { value: "none", label: "Not a member" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Customers {demo && <DemoBadge />}</span>}
        description="Everyone who has joined a campaign, earned points, claimed a reward or used a coupon."
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href="/dashboard/customers/segments" />}
          >
            <Users /> Segments
          </Button>
        }
      />
      {data && <Totals t={data.totals} />}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              set("page", 1);
            }}
            placeholder="Name or customer ID"
            aria-label="Search customers"
            className="h-8 pl-7"
          />
        </div>
        <FilterSelect
          label="Activity"
          value={f.activity}
          onChange={(v) => set("activity", v as CustomerListParams["activity"])}
          items={ACTIVITY_ITEMS}
          className="w-52"
        />
        <FilterSelect
          label="Tier"
          value={f.tier}
          onChange={(v) => set("tier", v as CustomerListParams["tier"])}
          items={tierItems}
          className="w-36"
        />
        <FilterSelect
          label="Consent"
          value={f.consent}
          onChange={(v) => set("consent", v as CustomerListParams["consent"])}
          items={CONSENT_ITEMS}
        />
        <FilterSelect
          label="Sort"
          value={f.sort}
          onChange={(v) => set("sort", v as CustomerListParams["sort"])}
          items={SORT_ITEMS}
          className="w-40 sm:ml-auto"
        />
      </div>

      {isPending ? (
        <div className="space-y-2 rounded-lg border bg-card p-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/customers"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.items.length === 0 ? (
        <EmptyState
          className="py-16"
          title={filtered ? "No customers match" : "No customers yet"}
          actions={
            filtered && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setF(INITIAL);
                }}
              >
                Clear filters
              </Button>
            )
          }
        >
          {filtered
            ? "Try another name or loosen the filters."
            : "Customers appear here when they join a campaign, scan a checkpoint or use a coupon."}
        </EmptyState>
      ) : (
        <div className={cn("space-y-3 transition-opacity", isPlaceholderData && "opacity-60")}>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Customer</TableHead>
                  <TableHead>Tier</TableHead>
                  <TableHead className="text-right">Points</TableHead>
                  <TableHead
                    className="text-right"
                    title="Checkpoints and visits confirmed by staff, code or receipt"
                  >
                    Verified
                  </TableHead>
                  <TableHead className="text-right">Rewards</TableHead>
                  <TableHead className="text-right">Coupons</TableHead>
                  <TableHead>Offers</TableHead>
                  <TableHead>Last active</TableHead>
                  <TableHead className="pr-4">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="pl-4">
                      <Link
                        href={`/dashboard/customers/${c.id}`}
                        className="font-medium hover:underline"
                      >
                        {c.label}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        <span className="font-mono">{c.id}</span> · since{" "}
                        {formatDate(c.firstSeenAt)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <TierBadge loyalty={c.loyalty} />
                    </TableCell>
                    <TableCell className="text-right tabular">
                      {c.loyalty ? formatNumber(c.loyalty.balance) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular">
                      {formatNumber(c.counts.verifiedActions)}
                    </TableCell>
                    <TableCell className="text-right tabular">
                      {formatNumber(c.counts.rewardsClaimed)}
                    </TableCell>
                    <TableCell className="text-right tabular">
                      {formatNumber(c.counts.couponsRedeemed)}
                    </TableCell>
                    <TableCell>
                      <ConsentIcons consent={c.consent} />
                    </TableCell>
                    <TableCell className="text-sm whitespace-nowrap text-muted-foreground">
                      {relativeTime(c.lastActiveAt, now)}
                    </TableCell>
                    <TableCell className="pr-4">
                      <ActivityBadge activity={c.activity} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {formatNumber(data.total)} customer{data.total === 1 ? "" : "s"}
            </span>
            <div className="flex items-center gap-2">
              <span>
                Page {data.page} of {pages}
              </span>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Previous page"
                disabled={f.page <= 1}
                onClick={() => set("page", f.page - 1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Next page"
                disabled={f.page >= pages}
                onClick={() => set("page", f.page + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
        </div>
      )}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        Names are shortened and contact details stay hidden. Customers sign themselves up through a
        campaign, so there’s no import or manual add here, and only they can opt in to offers.
      </p>
    </div>
  );
}
