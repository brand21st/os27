"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, Info } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { GiftStock } from "@/lib/dashboard/contracts";
import { useFestivalGifts } from "@/lib/dashboard/festival-queries";
import { formatNumber } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { EmptyState, QueryErrorState } from "../states";
import { FestivalGate, FestivalHeader, ScopeSelect, useScope } from "./shared";

function Stock({ g }: { g: GiftStock }) {
  if (g.total === null) return <span className="text-muted-foreground">Unlimited</span>;
  const low = g.available !== null && g.available <= Math.max(5, g.total * 0.1);
  return (
    <span className={cn("tabular-nums", low && "font-medium text-amber-700 dark:text-amber-300")}>
      {formatNumber(g.available ?? 0)} of {formatNumber(g.total)}
      {low && <span className="block text-xs font-normal">Running low</span>}
    </span>
  );
}

function GiftRows({ g }: { g: GiftStock }) {
  const [open, setOpen] = useState(false);
  const canOpen = g.byLocation.length > 0;
  return (
    <>
      <TableRow>
        <TableCell className="pl-4">
          <button
            type="button"
            disabled={!canOpen}
            aria-expanded={canOpen ? open : undefined}
            onClick={() => setOpen((o) => !o)}
            className="flex items-start gap-1.5 text-left disabled:cursor-default"
          >
            {canOpen ? (
              open ? (
                <ChevronDown className="mt-0.5 size-3.5 shrink-0" />
              ) : (
                <ChevronRight className="mt-0.5 size-3.5 shrink-0" />
              )
            ) : (
              <span className="w-3.5 shrink-0" />
            )}
            <span>
              <span className="block">{g.reward.name}</span>
              <span className="block text-xs text-muted-foreground">
                {g.sponsor ? `Sponsored by ${g.sponsor}` : "Festival gift"}
              </span>
            </span>
          </button>
        </TableCell>
        <TableCell>
          <Stock g={g} />
        </TableCell>
        <TableCell className="text-right tabular-nums">{g.waiting}</TableCell>
        <TableCell className="text-right tabular-nums">{g.handedOver}</TableCell>
        <TableCell className="text-right tabular-nums">{g.expired}</TableCell>
        <TableCell className="pr-4 text-right">
          <Link
            href={`/dashboard/rewards/${g.reward.id}`}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Reward
          </Link>
        </TableCell>
      </TableRow>
      {open &&
        g.byLocation.map((l) => (
          <TableRow key={l.id} className="bg-muted/30 text-sm">
            <TableCell className="pl-10 text-muted-foreground">{l.name}</TableCell>
            <TableCell />
            <TableCell />
            <TableCell className="text-right tabular-nums">{l.handedOver}</TableCell>
            <TableCell />
            <TableCell className="pr-4" />
          </TableRow>
        ))}
    </>
  );
}

function GiftDesk() {
  const { scope, merchant } = useScope();
  const { data, error, isPending, refetch } = useFestivalGifts(scope);
  const totals = (data ?? []).reduce(
    (a, g) => ({ waiting: a.waiting + g.waiting, handed: a.handed + g.handedOver }),
    { waiting: 0, handed: 0 },
  );

  return (
    <div className="space-y-5">
      <FestivalHeader
        title="Gift desk"
        description="Physical gifts people collect in person: what’s left, who’s waiting and where they were handed over."
        actions={<ScopeSelect />}
      />
      <p className="flex items-start gap-1.5 rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        Gifts are handed over at the counter by scanning the participant’s claim code, so each one
        is only given once. This page is for keeping an eye on stock, not for handing gifts over.
      </p>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /festivals/:id/gifts"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.length === 0 ? (
        <EmptyState className="py-16" title="No gifts to collect">
          {merchant
            ? `No gifts have been handed over at ${merchant.name} yet.`
            : "Create a reward with in-person pickup and it will be tracked here."}
        </EmptyState>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs text-muted-foreground">Gift types</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{data.length}</p>
            </div>
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs text-muted-foreground">Waiting to be collected</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{totals.waiting}</p>
            </div>
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs text-muted-foreground">
                Handed over{merchant ? ` at ${merchant.name}` : ""}
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{totals.handed}</p>
            </div>
          </div>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Gift</TableHead>
                  <TableHead>In stock</TableHead>
                  <TableHead className="text-right">Waiting</TableHead>
                  <TableHead className="text-right">Handed over</TableHead>
                  <TableHead className="text-right">Expired</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">Links</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((g) => (
                  <Fragment key={g.reward.id}>
                    <GiftRows g={g} />
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">
            Open a gift to see hand-overs by venue.
            {merchant
              ? ` Stock, waiting and expired are festival-wide, because a gift isn’t tied to a venue until it’s handed over. Handed over is ${merchant.name} only.`
              : ""}
          </p>
        </>
      )}
    </div>
  );
}

export function FestivalGiftsPage() {
  return (
    <FestivalGate>
      <GiftDesk />
    </FestivalGate>
  );
}
