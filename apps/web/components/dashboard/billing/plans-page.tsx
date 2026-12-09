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
import { USAGE_LABEL, overLimits } from "@/lib/dashboard/demo-billing";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { DemoBadge, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { RAZORPAY_NOTE, formatMoney, intervalLabel, isRunning, perInterval } from "./shared";

type Target = { plan: Plan; interval: BillingInterval };

function ConfirmDialog({
  b,
  target,
  current,
  demo,
  onClose,
}: {
  b: BillingOverview;
  target: Target | null;
  current?: Plan;
  demo: boolean;
  onClose: () => void;
}) {
  const change = useChangePlan();
  if (!target) return null;
  const { plan, interval } = target;
  const price = plan.price[interval]!;
  const running = isRunning(b);
  const keeping = running && plan.id === b.plan && interval === b.interval;
  const from = b.currentPeriodEnd ? formatDate(b.currentPeriodEnd) : "the end of this period";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {keeping
              ? `Keep ${plan.name} after ${from}?`
              : running
                ? `Switch to ${plan.name}, ${intervalLabel(interval)}?`
                : `Subscribe to ${plan.name}, ${intervalLabel(interval)}?`}
          </DialogTitle>
          <DialogDescription>
            {running
              ? `You keep ${current?.name ?? "your current plan"} until ${from}; ${keeping ? "it then carries on" : "then the new plan starts"}. You authorise it now in Razorpay Checkout, and the first charge is on ${from}.`
              : `You pay now in Razorpay Checkout, then every ${interval} until you cancel.`}
            {demo ? " In demo mode Razorpay doesn’t open and nothing is charged." : ""}
          </DialogDescription>
        </DialogHeader>
        <dl className="space-y-1.5 rounded-md border p-3 text-sm">
          <div className="flex justify-between font-medium">
            <dt>{plan.name}</dt>
            <dd className="tabular-nums">
              {formatMoney(price, plan.currency)}
              {perInterval(interval)}
            </dd>
          </div>
          <p className="text-xs text-muted-foreground">
            Charged exactly as shown. Razorpay’s invoice shows the tax.
          </p>
        </dl>
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Lock className="mt-0.5 size-3 shrink-0" />
          {RAZORPAY_NOTE}
        </p>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Not now</DialogClose>
          <Button
            disabled={change.isPending}
            onClick={() =>
              change.mutate({ plan: plan.id, interval }, { onSettled: () => onClose() })
            }
          >
            {change.isPending ? "Opening Razorpay…" : "Continue to payment"}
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
  const running = isRunning(b);
  const isCurrent = running && plan.id === b.plan && interval === b.interval;
  const isScheduled =
    b.scheduledChange?.plan === plan.id && b.scheduledChange.interval === interval;
  const over = isCurrent ? [] : overLimits(b.usage, plan);
  const price = plan.price[interval];
  const keys = Object.keys(USAGE_LABEL) as UsageMetric[];
  const verb = !running
    ? `Subscribe to ${plan.name}`
    : isCurrent
      ? `Keep ${plan.name}`
      : plan.id === b.plan
        ? `Switch to ${intervalLabel(interval)}`
        : `Switch to ${plan.name}`;
  const showButton = !isCurrent || b.cancelAtPeriodEnd || !!b.scheduledChange;
  const reason =
    price === null
      ? `Not available ${intervalLabel(interval)} yet.`
      : isScheduled
        ? `Starts on ${formatDate(b.scheduledChange!.at)}.`
        : locked
          ? locked
          : !b.ready
            ? (b.setupNote ?? "Billing isn’t open yet.")
            : b.status === "past_due"
              ? "The last payment didn’t go through. Plan changes wait until it’s paid."
              : b.status === "activating"
                ? "Your subscription is starting. Try again once the first payment has gone through."
                : undefined;
  const yearly = plan.price.year;
  const monthly = plan.price.month;
  const saving =
    interval === "year" && yearly !== null && monthly !== null && yearly < monthly * 12
      ? Math.round(((monthly * 12 - yearly) / (monthly * 12)) * 100)
      : null;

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
        {price === null ? (
          <span className="text-sm text-muted-foreground">Not on sale {intervalLabel(interval)}</span>
        ) : (
          <>
            <span className="text-2xl font-semibold tabular-nums">
              {formatMoney(price, plan.currency)}
            </span>
            <span className="text-sm text-muted-foreground">{perInterval(interval)}</span>
          </>
        )}
      </p>
      {saving !== null && saving > 0 && (
        <p className="text-xs text-muted-foreground">
          {saving}% less than paying monthly for a year
        </p>
      )}

      <ul className="mt-4 space-y-1.5 text-sm">
        {keys.map((k) => {
          const limit = plan.limits[k];
          const isOver = limit !== null && b.usage[k] > limit;
          return (
            <li key={k} className="flex justify-between gap-2">
              <span className="text-muted-foreground">{USAGE_LABEL[k]}</span>
              <span
                className={cn(
                  "tabular-nums",
                  isOver && "font-medium text-amber-700 dark:text-amber-300",
                )}
              >
                {limit === null ? "Unlimited" : formatNumber(limit)}
              </span>
            </li>
          );
        })}
      </ul>
      {plan.features.length > 0 && (
        <ul className="mt-4 space-y-1.5 border-t pt-4 text-sm">
          {plan.features.map((f) => (
            <li key={f} className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
              {f}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-auto space-y-2 pt-5">
        {showButton && (
          <Button className="w-full" disabled={!!reason} onClick={onPick}>
            {verb}
          </Button>
        )}
        {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
        {!isScheduled && over.length > 0 && (
          <ul className="space-y-0.5 text-xs text-amber-700 dark:text-amber-300">
            {over.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function PlansPage() {
  const { demo, permissions } = useWorkspace();
  const can = useCanWrite("billing");
  const locked = !can.allowed
    ? can.reason
    : !demo && !permissions.has("billing.manage")
      ? "Only organisation owners can change the plan."
      : undefined;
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
        description="Switches start when the period you’ve paid for ends, so nothing paid for is lost."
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
                {i === "month" ? "Monthly" : "Yearly"}
              </button>
            ))}
          </div>
        }
      />
      {demo && (
        <p className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          Example plans and prices for the demo, not Engage OS pricing.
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
      ) : plans.data.length === 0 ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          No plans are set up yet. {b.setupNote ?? ""}
        </p>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            {plans.data.map((p) => (
              <PlanCard
                key={p.id}
                plan={p}
                b={b}
                interval={shown}
                locked={locked}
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
            demo={demo}
            onClose={() => setTarget(null)}
          />
        </>
      )}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 size-3.5 shrink-0" />
        Only organisation owners can change the plan. Prices come from Razorpay.
      </p>
    </div>
  );
}
