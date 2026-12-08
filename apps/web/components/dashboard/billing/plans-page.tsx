"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Building2, Check, Info, Lock } from "lucide-react";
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
import { useBilling, useChangePlan, usePlans } from "@/lib/dashboard/billing-queries";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type {
  BillingInterval,
  BillingOverview,
  Plan,
  UsageMetric,
} from "@/lib/dashboard/contracts";
import { USAGE_LABEL, isUpgrade, overLimits } from "@/lib/dashboard/demo-billing";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { DemoBadge, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { GST_RATE, changeTiming, formatMoney, intervalLabel, perInterval } from "./shared";

type Target = { plan: Plan; interval: BillingInterval };

function ConfirmDialog({
  b,
  target,
  current,
  onClose,
}: {
  b: BillingOverview;
  target: Target | null;
  current?: Plan;
  onClose: () => void;
}) {
  const change = useChangePlan();
  if (!target) return null;
  const { plan, interval } = target;
  const price = plan.price[interval];
  const now = changeTiming(b, plan.id, interval) === "now";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Switch to {plan.name}, {intervalLabel(interval)}?
          </DialogTitle>
          <DialogDescription>
            {now
              ? interval !== b.interval
                ? "A new yearly period starts today and is charged now, less credit for the unused part of this period."
                : "The new plan starts right away. You’re charged now for the rest of this period, less credit for the unused part of your current plan."
              : `You keep ${current?.name ?? "your current plan"}, ${intervalLabel(b.interval)} until ${formatDate(b.currentPeriodEnd)}, then the new plan starts. You can undo this until then.`}
          </DialogDescription>
        </DialogHeader>
        <dl className="space-y-1.5 rounded-md border p-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{plan.name}</dt>
            <dd className="tabular-nums">
              {formatMoney(price, plan.currency)}
              {perInterval(interval)}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">GST (18%)</dt>
            <dd className="tabular-nums">
              {formatMoney(Math.round(price * GST_RATE), plan.currency)}
            </dd>
          </div>
          <div className="flex justify-between border-t pt-1.5 font-medium">
            <dt>Each {interval}</dt>
            <dd className="tabular-nums">
              {formatMoney(price + Math.round(price * GST_RATE), plan.currency)}
            </dd>
          </div>
        </dl>
        {b.cancelAtPeriodEnd && now && (
          <p className="text-xs text-muted-foreground">
            This also keeps your subscription running instead of ending it.
          </p>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Not now</DialogClose>
          <Button
            disabled={change.isPending}
            onClick={() =>
              change.mutate({ plan: plan.id, interval }, { onSuccess: () => onClose() })
            }
          >
            {now ? "Switch now" : "Schedule switch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PlanCard({
  plan,
  b,
  interval,
  locked,
  onPick,
}: {
  plan: Plan;
  b: BillingOverview;
  interval: BillingInterval;
  locked?: string;
  onPick: () => void;
}) {
  const isCurrent = plan.id === b.plan && interval === b.interval;
  const isScheduled =
    b.scheduledChange?.plan === plan.id && b.scheduledChange.interval === interval;
  const blocked = isCurrent ? [] : overLimits(b.usage, plan.id);
  const price = plan.price[interval];
  const keys = Object.keys(USAGE_LABEL) as UsageMetric[];
  const verb =
    plan.id === b.plan
      ? `Switch to ${intervalLabel(interval)}`
      : isUpgrade(b.plan, plan.id)
        ? `Upgrade to ${plan.name}`
        : `Move to ${plan.name}`;
  const reason = isCurrent
    ? undefined
    : isScheduled
      ? `Starts on ${formatDate(b.scheduledChange!.at)}.`
      : locked
        ? locked
        : b.status === "past_due"
          ? "Update the card and pay the open invoice first."
          : blocked.length
            ? "Your current usage is over this plan’s limits."
            : undefined;

  return (
    <section
      className={cn(
        "flex flex-col rounded-lg border bg-card p-4",
        isCurrent && "border-primary ring-1 ring-primary",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{plan.name}</h2>
        {isCurrent && (
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
            Current plan
          </span>
        )}
        {isScheduled && (
          <span className="rounded-full bg-sky-500/10 px-2 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300">
            Scheduled
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{plan.summary}</p>
      <p className="mt-4">
        <span className="text-2xl font-semibold tabular-nums">
          {formatMoney(price, plan.currency)}
        </span>
        <span className="text-sm text-muted-foreground">{perInterval(interval)} + GST</span>
      </p>
      {interval === "year" && (
        <p className="text-xs text-muted-foreground">
          {formatMoney(Math.round(price / 12), plan.currency)}/month, two months free
        </p>
      )}

      <ul className="mt-4 space-y-1.5 text-sm">
        {keys.map((k) => {
          const limit = plan.limits[k];
          const over = limit !== null && b.usage[k] > limit;
          return (
            <li key={k} className="flex justify-between gap-2">
              <span className="text-muted-foreground">{USAGE_LABEL[k]}</span>
              <span
                className={cn("tabular-nums", over && "font-medium text-red-700 dark:text-red-300")}
              >
                {limit === null ? "Unlimited" : formatNumber(limit)}
              </span>
            </li>
          );
        })}
      </ul>
      <ul className="mt-4 space-y-1.5 border-t pt-4 text-sm">
        {plan.features.map((f) => (
          <li key={f} className="flex items-start gap-2">
            <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
            {f}
          </li>
        ))}
      </ul>

      <div className="mt-auto space-y-2 pt-5">
        {!isCurrent && (
          <Button className="w-full" disabled={!!reason} onClick={onPick}>
            {verb}
          </Button>
        )}
        {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
        {!isCurrent && !isScheduled && blocked.length > 0 && (
          <ul className="space-y-0.5 text-xs text-red-700 dark:text-red-300">
            {blocked.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function PlansPage() {
  const { demo } = useWorkspace();
  const can = useCanWrite("billing");
  const billing = useBilling();
  const plans = usePlans();
  const [interval, setInterval] = useState<BillingInterval | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const b = billing.data;
  const shown = interval ?? b?.interval ?? "month";
  const error = billing.error ?? plans.error;

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/billing"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Billing
      </Link>
      <PageHeader
        title={<span className="flex items-center gap-2">Plans {demo && <DemoBadge />}</span>}
        description="Upgrades start right away. Downgrades wait for the end of the period you’ve paid for."
        actions={
          <div
            role="radiogroup"
            aria-label="Billing interval"
            className="inline-flex rounded-md border p-0.5"
          >
            {(["month", "year"] as const).map((i) => (
              <button
                key={i}
                role="radio"
                aria-checked={shown === i}
                onClick={() => setInterval(i)}
                className={cn(
                  "rounded px-3 py-1 text-sm transition-colors",
                  shown === i
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {i === "month" ? "Monthly" : "Yearly · 2 months free"}
              </button>
            ))}
          </div>
        }
      />
      {demo && (
        <p className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          Example plans and prices for the demo, not Engage OS pricing. Prices exclude 18% GST.
        </p>
      )}

      {billing.isPending || plans.isPending ? (
        <div className="grid gap-3 md:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-96 w-full" />
          ))}
        </div>
      ) : error || !b || !plans.data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/billing/plans"
          onRetry={() => {
            billing.refetch();
            plans.refetch();
          }}
          className="py-16"
        />
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            {plans.data.map((p) => (
              <PlanCard
                key={p.id}
                plan={p}
                b={b}
                interval={shown}
                locked={can.allowed ? undefined : can.reason}
                onPick={() => setTarget({ plan: p, interval: shown })}
              />
            ))}
          </div>
          <div className="flex items-start gap-3 rounded-lg border bg-card p-4">
            <Building2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="text-sm">
              <p className="font-medium">Enterprise</p>
              <p className="text-muted-foreground">
                Custom limits, invoicing by bank transfer and a signed agreement for large festivals
                and franchise networks. Talk to the Engage OS team; it isn’t set up from the
                dashboard.
              </p>
            </div>
          </div>
          <ConfirmDialog
            b={b}
            target={target}
            current={plans.data.find((p) => p.id === b.plan)}
            onClose={() => setTarget(null)}
          />
        </>
      )}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 size-3.5 shrink-0" />
        Only organisation owners can change the plan. The API checks limits again when the switch
        happens.
      </p>
    </div>
  );
}
