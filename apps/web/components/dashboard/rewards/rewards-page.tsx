"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { MoreHorizontal, Pause, Pencil, Play, Plus, Search, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { Reward, RewardStatus, RewardType } from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { useRewards, useSetRewardStatus } from "@/lib/dashboard/reward-queries";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { ClaimsTab } from "./claims-tab";
import { LedgerTab } from "./ledger-tab";
import { RedemptionsTab } from "./redemptions-tab";
import {
  FilterSelect,
  InventoryBar,
  REWARD_TYPE_ORDER,
  REWARD_TYPES,
  RewardStatusBadge,
  RewardTypeLabel,
  eligibilityText,
  valueText,
} from "./shared";

const VIEWS = [
  { value: "inventory", label: "Inventory" },
  { value: "claims", label: "Claims" },
  { value: "redemptions", label: "Redemptions" },
  { value: "ledger", label: "Points ledger" },
] as const;
type View = (typeof VIEWS)[number]["value"];

const TYPE_ITEMS = [
  { value: "all", label: "All types" },
  ...REWARD_TYPE_ORDER.map((t) => ({ value: t, label: REWARD_TYPES[t].label })),
];
const STATUS_ITEMS = [
  { value: "all", label: "All but archived" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "draft", label: "Draft" },
  { value: "archived", label: "Archived" },
];

function Totals({ items }: { items: Reward[] }) {
  const finite = items.filter((r) => r.inventory.total !== null);
  const add = (pick: (r: Reward) => number) => items.reduce((a, r) => a + pick(r), 0);
  const stats = [
    {
      label: "Total inventory",
      value: finite.reduce((a, r) => a + (r.inventory.total ?? 0), 0),
      sub:
        finite.length === items.length
          ? "Across all rewards shown"
          : `${items.length - finite.length} unlimited not counted`,
    },
    {
      label: "Available",
      value: finite.reduce((a, r) => a + (r.inventory.available ?? 0), 0),
      sub: "Ready to be claimed",
    },
    { label: "Reserved", value: add((r) => r.inventory.reserved), sub: "Held during checkout" },
    { label: "Claimed", value: add((r) => r.inventory.claimed), sub: "Waiting to be redeemed" },
    { label: "Redeemed", value: add((r) => r.inventory.redeemed), sub: "Used, all time" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {stats.map((s) => (
        <div key={s.label} className="rounded-lg border bg-card p-3">
          <p className="text-xs text-muted-foreground">{s.label}</p>
          <p className="mt-1 text-xl font-semibold tabular">{formatNumber(s.value)}</p>
          <p className="text-xs text-muted-foreground">{s.sub}</p>
        </div>
      ))}
    </div>
  );
}

function InventoryView() {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [type, setType] = useState<RewardType | "all">("all");
  const [status, setStatus] = useState<RewardStatus | "all">("all");
  const { data, error, isPending, isPlaceholderData, refetch } = useRewards({ q, type, status });
  const setRewardStatus = useSetRewardStatus();
  const can = useCanWrite("rewards");
  const filtered = !!q || type !== "all" || status !== "all";

  return (
    <div className="space-y-4">
      {data && data.length > 0 && <Totals items={data} />}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-60">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Reward or sponsor"
            aria-label="Search rewards"
            className="h-8 pl-7"
          />
        </div>
        <FilterSelect
          label="Type"
          value={type}
          onChange={(v) => setType(v as RewardType | "all")}
          items={TYPE_ITEMS}
        />
        <FilterSelect
          label="Status"
          value={status}
          onChange={(v) => setStatus(v as RewardStatus | "all")}
          items={STATUS_ITEMS}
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
          endpoint="GET /api/v1/rewards"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.length === 0 ? (
        <EmptyState
          className="py-16"
          title={filtered ? "No rewards match" : "No rewards yet"}
          actions={
            filtered ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setType("all");
                  setStatus("all");
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button
                size="sm"
                nativeButton={false}
                render={<Link href="/dashboard/rewards/new" />}
              >
                <Plus /> Create reward
              </Button>
            )
          }
        >
          {filtered
            ? "Try another type, status or search."
            : "Add gifts, coupons, digital rewards or points, then set who can claim them."}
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
                <TableHead className="pl-4">Reward</TableHead>
                <TableHead>Who can claim</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="w-56">Stock</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-10 pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-4">
                    <Link
                      href={`/dashboard/rewards/${r.id}`}
                      className="block max-w-64 truncate font-medium hover:underline"
                    >
                      {r.name}
                    </Link>
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <RewardTypeLabel type={r.type} className="text-xs" />
                      {r.type !== "physical_gift" &&
                        r.type !== "digital" &&
                        r.type !== "loyalty_benefit" && <span>· {valueText(r)}</span>}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-56">
                    <span className="block truncate text-sm">{eligibilityText(r.eligibility)}</span>
                  </TableCell>
                  <TableCell className="text-right tabular">
                    {r.pointsCost ? `${formatNumber(r.pointsCost)} pts` : "Free"}
                  </TableCell>
                  <TableCell>
                    <InventoryBar inv={r.inventory} />
                    <span className="mt-1 block text-xs text-muted-foreground tabular">
                      {r.inventory.total === null
                        ? `Unlimited · ${formatNumber(r.inventory.redeemed)} redeemed`
                        : `${formatNumber(r.inventory.available ?? 0)} of ${formatNumber(r.inventory.total)} left`}
                    </span>
                  </TableCell>
                  <TableCell>
                    <RewardStatusBadge status={r.status} />
                  </TableCell>
                  <TableCell className="pr-4">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${r.name}`}
                          />
                        }
                      >
                        <MoreHorizontal />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuItem render={<Link href={`/dashboard/rewards/${r.id}`} />}>
                          View details
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          render={<Link href={`/dashboard/rewards/${r.id}/edit`} />}
                        >
                          <Pencil /> Edit
                        </DropdownMenuItem>
                        {(r.status === "active" || r.status === "paused") && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled={!can.allowed}
                              onClick={() =>
                                setRewardStatus.mutate({
                                  id: r.id,
                                  status: r.status === "active" ? "paused" : "active",
                                })
                              }
                            >
                              {r.status === "active" ? <Pause /> : <Play />}
                              {r.status === "active" ? "Pause claims" : "Resume claims"}
                            </DropdownMenuItem>
                          </>
                        )}
                        {!can.allowed && (
                          <p className="px-2 py-1.5 text-xs text-muted-foreground">{can.reason}</p>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export function RewardsPage() {
  const { demo } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const raw = searchParams.get("view");
  const view: View = VIEWS.some((v) => v.value === raw) ? (raw as View) : "inventory";
  const setView = (v: View) => {
    const next = new URLSearchParams(searchParams);
    if (v === "inventory") next.delete("view");
    else next.set("view", v);
    router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Rewards {demo && <DemoBadge />}</span>}
        description="Reward inventory, who can claim it, and every claim, redemption and points movement."
        actions={
          <Button size="sm" nativeButton={false} render={<Link href="/dashboard/rewards/new" />}>
            <Plus /> Create reward
          </Button>
        }
      />
      <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList>
            {VIEWS.map((v) => (
              <TabsTrigger key={v.value} value={v.value}>
                {v.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      {view === "inventory" && <InventoryView />}
      {view === "claims" && <ClaimsTab />}
      {view === "redemptions" && <RedemptionsTab />}
      {view === "ledger" && <LedgerTab />}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        Claims, redemptions, stock changes and points are written by the server in one transaction,
        so stock can’t be oversold, a token can’t be used twice and a balance can’t go below zero.
      </p>
    </div>
  );
}
