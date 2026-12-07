"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { Ban, Search } from "lucide-react";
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
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { ClaimStatus, RewardClaim } from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { useClaims, useRewards } from "@/lib/dashboard/reward-queries";
import { EmptyState, QueryErrorState } from "../states";
import { CancelClaimDialog } from "./dialogs";
import { CLAIM_STATUS, ClaimStatusBadge, FilterSelect, Pager, formatDateTime } from "./shared";

const STATUS_ITEMS = [
  { value: "all", label: "All statuses" },
  ...(Object.keys(CLAIM_STATUS) as ClaimStatus[]).map((s) => ({
    value: s,
    label: CLAIM_STATUS[s].label,
  })),
];

export function useRewardItems() {
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  return [
    { value: "all", label: "All rewards" },
    ...(rewards.data ?? []).map((r) => ({ value: r.id, label: r.name })),
  ];
}

function when(c: RewardClaim) {
  if (c.status === "redeemed") return { label: "Redeemed", at: c.redeemedAt };
  if (c.status === "reserved") return { label: "Hold ends", at: c.expiresAt };
  if (c.status === "claimed") return { label: "Expires", at: c.expiresAt };
  if (c.status === "expired") return { label: "Expired", at: c.expiresAt };
  return { label: "Cancelled", at: null };
}

/** Claims management. Pass `rewardId` to show one reward's claims (reward column hidden). */
export function ClaimsTab({ rewardId }: { rewardId?: string }) {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [status, setStatus] = useState<ClaimStatus | "all">("all");
  const [reward, setReward] = useState("all");
  const [page, setPage] = useState(1);
  const [cancelling, setCancelling] = useState<RewardClaim | null>(null);
  const rewardItems = useRewardItems();
  const can = useCanWrite("rewards");
  const { data, error, isPending, isPlaceholderData, refetch } = useClaims({
    q,
    status,
    rewardId: rewardId ?? reward,
    page,
  });
  const filtered = !!q || status !== "all" || (!rewardId && reward !== "all");
  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(1);
    };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-60">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => reset(setQuery)(e.target.value)}
            placeholder="Customer or claim ID"
            aria-label="Search claims"
            className="h-8 pl-7"
          />
        </div>
        <FilterSelect
          label="Claim status"
          value={status}
          onChange={reset((v: string) => setStatus(v as ClaimStatus | "all"))}
          items={STATUS_ITEMS}
          className="w-40"
        />
        {!rewardId && (
          <FilterSelect
            label="Reward"
            value={reward}
            onChange={reset(setReward)}
            items={rewardItems}
            className="w-56"
          />
        )}
      </div>

      {isPending ? (
        <div className="space-y-2 rounded-lg border bg-card p-4">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/rewards/claims"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.items.length === 0 ? (
        <EmptyState className="py-12" title={filtered ? "No claims match" : "No claims yet"}>
          {filtered
            ? "Try another status, reward or search."
            : "Claims appear here when customers claim a reward."}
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
                  <TableHead className="pl-4">Customer</TableHead>
                  {!rewardId && <TableHead>Reward</TableHead>}
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Points</TableHead>
                  <TableHead>Claimed</TableHead>
                  <TableHead>Next</TableHead>
                  <TableHead className="w-28 pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((c) => {
                  const w = when(c);
                  const open = c.status === "reserved" || c.status === "claimed";
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="pl-4">
                        <span className="block font-medium">{c.customer.label}</span>
                        <span className="block font-mono text-xs text-muted-foreground">
                          {c.id}
                        </span>
                      </TableCell>
                      {!rewardId && (
                        <TableCell className="max-w-52">
                          <Link
                            href={`/dashboard/rewards/${c.reward.id}`}
                            className="block truncate hover:underline"
                          >
                            {c.reward.name}
                          </Link>
                        </TableCell>
                      )}
                      <TableCell>
                        <ClaimStatusBadge status={c.status} />
                        {c.cancelledReason && (
                          <span className="block text-xs text-muted-foreground">
                            {c.cancelledReason}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular">
                        {c.pointsSpent ? formatNumber(c.pointsSpent) : "—"}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {formatDateTime(c.claimedAt)}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {w.at ? (
                          <>
                            <span className="block text-xs text-muted-foreground">{w.label}</span>
                            {formatDateTime(w.at)}
                          </>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        {open && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!can.allowed}
                            title={can.reason}
                            onClick={() => setCancelling(c)}
                          >
                            <Ban /> Cancel
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <Pager page={page} total={data.total} noun={["claim", "claims"]} onPage={setPage} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Claims are redeemed by staff scanning the customer’s single-use token, not from here.
        {!can.allowed && ` ${can.reason}`}
      </p>
      <CancelClaimDialog claim={cancelling} onClose={() => setCancelling(null)} />
    </div>
  );
}
