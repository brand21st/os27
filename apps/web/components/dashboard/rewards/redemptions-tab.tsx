"use client";

import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { RewardClaim } from "@/lib/dashboard/contracts";
import { useLocations } from "@/lib/dashboard/network-queries";
import { useRedemptions } from "@/lib/dashboard/reward-queries";
import { EmptyState, QueryErrorState } from "../states";
import { useRewardItems } from "./claims-tab";
import { FilterSelect, Pager, formatDateTime } from "./shared";

const METHOD: Record<NonNullable<RewardClaim["method"]>, string> = {
  token_scan: "Token scanned",
  staff_code: "Staff code",
  automatic: "Delivered in app",
};

export function RedemptionsTab() {
  const [reward, setReward] = useState("all");
  const [location, setLocation] = useState("all");
  const [page, setPage] = useState(1);
  const rewardItems = useRewardItems();
  const locations = useLocations({ q: "", businessId: "all", status: "all" });
  const locationItems = [
    { value: "all", label: "All places" },
    ...(locations.data ?? []).map((l) => ({ value: l.id, label: l.name })),
    { value: "online", label: "In app (no location)" },
  ];
  const { data, error, isPending, isPlaceholderData, refetch } = useRedemptions({
    rewardId: reward,
    locationId: location,
    page,
  });
  const filtered = reward !== "all" || location !== "all";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect
          label="Reward"
          value={reward}
          onChange={(v) => {
            setReward(v);
            setPage(1);
          }}
          items={rewardItems}
          className="w-56"
        />
        <FilterSelect
          label="Where"
          value={location}
          onChange={(v) => {
            setLocation(v);
            setPage(1);
          }}
          items={locationItems}
          className="w-56"
        />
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
          endpoint="GET /api/v1/rewards/redemptions"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.items.length === 0 ? (
        <EmptyState
          className="py-12"
          title={filtered ? "No redemptions match" : "No redemptions yet"}
        >
          {filtered
            ? "Try another reward or place."
            : "Each redemption is listed here with where it happened and who verified it."}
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
                  <TableHead className="pl-4">Redeemed</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Reward</TableHead>
                  <TableHead>Where</TableHead>
                  <TableHead className="pr-4">Verified</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="pl-4 whitespace-nowrap">
                      {formatDateTime(c.redeemedAt)}
                    </TableCell>
                    <TableCell>
                      <span className="block font-medium">{c.customer.label}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{c.id}</span>
                    </TableCell>
                    <TableCell className="max-w-52">
                      <Link
                        href={`/dashboard/rewards/${c.reward.id}`}
                        className="block truncate hover:underline"
                      >
                        {c.reward.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {c.location ? (
                        <Link
                          href={`/dashboard/locations/${c.location.id}`}
                          className="hover:underline"
                        >
                          {c.location.name}
                        </Link>
                      ) : (
                        "In app"
                      )}
                    </TableCell>
                    <TableCell className="pr-4">
                      <span className="block">{c.method ? METHOD[c.method] : "—"}</span>
                      {c.verifiedBy && (
                        <span className="block text-xs text-muted-foreground">
                          by {c.verifiedBy}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager
            page={page}
            total={data.total}
            noun={["redemption", "redemptions"]}
            onPage={setPage}
          />
        </div>
      )}
    </div>
  );
}
