"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Archive, ArrowLeft, Gift, PackagePlus, Pause, Pencil, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { Reward } from "@/lib/dashboard/contracts";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { useReward, useSetRewardStatus } from "@/lib/dashboard/reward-queries";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { ClaimsTab } from "./claims-tab";
import { AdjustStockDialog } from "./dialogs";
import {
  InventoryBar,
  REWARD_TYPES,
  RewardStatusBadge,
  RewardTypeLabel,
  ruleText,
  valueText,
} from "./shared";

const FULFILMENT: Record<Reward["fulfilment"], string> = {
  pickup: "Collected in person. Staff scan the customer’s token.",
  digital: "Delivered in the app when claimed.",
  automatic: "Applied automatically when claimed.",
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular">{value}</p>
      <p className="text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}

export function RewardDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  const { data: r, error, isPending, refetch } = useReward(id);
  const setStatus = useSetRewardStatus();
  const can = useCanWrite("rewards");
  const [adjusting, setAdjusting] = useState(false);
  const [archiving, setArchiving] = useState(false);

  if (isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (error) {
    if (error instanceof ApiError && error.status === 404)
      return (
        <StatePanel icon={<Gift />} title="Reward not found" className="py-16">
          It may have been removed, or it belongs to another workspace.{" "}
          <Link href="/dashboard/rewards" className="text-primary hover:underline">
            Back to rewards
          </Link>
        </StatePanel>
      );
    return (
      <QueryErrorState
        error={error}
        endpoint={`GET /api/v1/rewards/${id}`}
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  }

  const inv = r.inventory;
  const pct = (n: number) =>
    inv.total ? `${Math.round((n / inv.total) * 100)}% of stock` : "Unlimited stock";
  const canLive = r.status === "draft" || r.status === "paused";

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/rewards"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Rewards
      </Link>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {r.name} <RewardStatusBadge status={r.status} />
            {demo && <DemoBadge />}
          </h1>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <RewardTypeLabel type={r.type} />
            {r.type !== "physical_gift" && <span>· {valueText(r)}</span>}
            <span>
              · {r.pointsCost ? `${formatNumber(r.pointsCost)} points` : "Free once eligible"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {r.status !== "archived" && (
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href={`/dashboard/rewards/${r.id}/edit`} />}
            >
              <Pencil /> Edit
            </Button>
          )}
          {inv.total !== null && r.status !== "archived" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              onClick={() => setAdjusting(true)}
            >
              <PackagePlus /> Adjust stock
            </Button>
          )}
          {r.status === "active" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed || setStatus.isPending}
              onClick={() => setStatus.mutate({ id: r.id, status: "paused" })}
            >
              <Pause /> Pause claims
            </Button>
          )}
          {canLive && (
            <Button
              size="sm"
              disabled={!can.allowed || setStatus.isPending}
              onClick={() => setStatus.mutate({ id: r.id, status: "active" })}
            >
              <Play /> {r.status === "draft" ? "Make live" : "Resume claims"}
            </Button>
          )}
          {r.status !== "archived" && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!can.allowed}
              onClick={() => setArchiving(true)}
            >
              <Archive /> Archive
            </Button>
          )}
        </div>
      </div>
      {!can.allowed && <p className="text-xs text-muted-foreground">{can.reason}</p>}
      {r.status === "paused" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          Paused. Customers can’t make new claims. Existing claims can still be redeemed.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Stat
          label="Total inventory"
          value={inv.total === null ? "Unlimited" : formatNumber(inv.total)}
          sub={inv.total === null ? "No stock limit" : "Items in stock overall"}
        />
        <Stat
          label="Available"
          value={inv.available === null ? "Unlimited" : formatNumber(inv.available)}
          sub={inv.available === null ? "Always claimable" : pct(inv.available)}
        />
        <Stat label="Reserved" value={formatNumber(inv.reserved)} sub="Held up to 15 minutes" />
        <Stat label="Claimed" value={formatNumber(inv.claimed)} sub="Waiting to be redeemed" />
        <Stat label="Redeemed" value={formatNumber(inv.redeemed)} sub={pct(inv.redeemed)} />
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <section className="space-y-3 rounded-lg border bg-card p-4">
          <h2 className="text-sm font-medium">Stock</h2>
          <InventoryBar inv={inv} legend />
        </section>
        <section className="rounded-lg border bg-card p-4">
          <h2 className="mb-2 text-sm font-medium">Who can claim</h2>
          {r.eligibility.rules.length === 0 ? (
            <p className="text-sm">Every customer in this workspace.</p>
          ) : (
            <>
              <p className="mb-2 text-xs text-muted-foreground">
                {r.eligibility.rules.length > 1
                  ? r.eligibility.match === "all"
                    ? "Customers must meet all of these:"
                    : "Customers must meet at least one of these:"
                  : "Customers must meet this:"}
              </p>
              <ul className="space-y-1.5 text-sm">
                {r.eligibility.rules.map((rule, i) => (
                  <li key={i} className="rounded-md bg-muted/50 px-2.5 py-1.5">
                    {ruleText(rule)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {r.pointsCost > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Claiming also spends {formatNumber(r.pointsCost)} points from their wallet.
            </p>
          )}
        </section>
      </div>

      <section className="rounded-lg border bg-card p-4">
        <h2 className="mb-1 text-sm font-medium">Details</h2>
        {r.description && <p className="mb-2 text-sm text-muted-foreground">{r.description}</p>}
        <dl className="divide-y">
          <Row label="Type">{REWARD_TYPES[r.type].label}</Row>
          {r.sponsor && <Row label="Sponsor">{r.sponsor}</Row>}
          <Row label="Fulfilment">{FULFILMENT[r.fulfilment]}</Row>
          {r.redeemAt.length > 0 && (
            <Row label="Redeem at">
              {r.redeemAt.map((l, i) => (
                <span key={l.id}>
                  {i > 0 && ", "}
                  <Link href={`/dashboard/locations/${l.id}`} className="hover:underline">
                    {l.name}
                  </Link>
                </span>
              ))}
            </Row>
          )}
          <Row label="Per customer">
            Up to {r.perCustomerLimit} {r.perCustomerLimit === 1 ? "claim" : "claims"}
          </Row>
          {r.fulfilment === "pickup" && (
            <Row label="Claim valid for">
              {r.claimValidDays} {r.claimValidDays === 1 ? "day" : "days"}, then it expires and goes
              back to stock
            </Row>
          )}
          <Row label="Can be claimed">
            {r.validFrom || r.validUntil
              ? `${formatDate(r.validFrom)} – ${formatDate(r.validUntil)}`
              : "No date limit"}
          </Row>
          <Row label="Last updated">{formatDate(r.updatedAt)}</Row>
        </dl>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Claims</h2>
        <ClaimsTab rewardId={r.id} />
      </section>

      <AdjustStockDialog reward={r} open={adjusting} onOpenChange={setAdjusting} />
      <Dialog open={archiving} onOpenChange={setArchiving}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Archive {r.name}?</DialogTitle>
            <DialogDescription>
              It’s hidden from customers and from this list.{" "}
              {formatNumber(inv.claimed + inv.reserved)} open{" "}
              {inv.claimed + inv.reserved === 1 ? "claim stays" : "claims stay"} valid until
              redeemed or expired. History and the ledger are kept.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button
              variant="destructive"
              disabled={setStatus.isPending}
              onClick={() =>
                setStatus.mutate(
                  { id: r.id, status: "archived" },
                  { onSuccess: () => setArchiving(false) },
                )
              }
            >
              <Archive /> Archive reward
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
