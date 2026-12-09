"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  BadgeCheck,
  Ban,
  Coins,
  Gift,
  Lock,
  Minus,
  Plus,
  ShieldCheck,
  Ticket,
  UserRound,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  PointsAdjustmentInput,
  type ConsentChannel,
  type CustomerDetail as Customer,
  type PointsAdjustmentParsed,
  type TimelineKind,
} from "@/lib/dashboard/contracts";
import {
  useAdjustPoints,
  useCustomer,
  useCustomerTimeline,
  useWithdrawConsent,
} from "@/lib/dashboard/customer-queries";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, formatNumber, relativeTime } from "@/lib/dashboard/format";
import { FieldError } from "../network/shared";
import { Panel } from "../overview/panels";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { ActivityBadge, CHANNELS, TierBadge, initials } from "./shared";

const plural = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`;

function Stat({ label, value, sub }: { label: string; value: string; sub: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular">{value}</p>
      <div className="text-xs text-muted-foreground">{sub}</div>
    </div>
  );
}

/* ---------- Timeline ---------- */

const KIND: Record<TimelineKind, { icon: LucideIcon; tone: string }> = {
  points_earned: { icon: BadgeCheck, tone: "text-emerald-600 bg-emerald-500/10" },
  points_spent: { icon: Coins, tone: "text-muted-foreground bg-muted" },
  points_adjusted: { icon: Wrench, tone: "text-amber-700 dark:text-amber-300 bg-amber-500/10" },
  reward_claimed: { icon: Gift, tone: "text-primary bg-primary/10" },
  reward_redeemed: { icon: Gift, tone: "text-emerald-600 bg-emerald-500/10" },
  reward_cancelled: { icon: Ban, tone: "text-muted-foreground bg-muted" },
  coupon_redeemed: { icon: Ticket, tone: "text-violet-600 bg-violet-500/10" },
  consent: { icon: ShieldCheck, tone: "text-sky-600 bg-sky-500/10" },
};

const PAGE = 15;

function Timeline({ id, now }: { id: string; now: number }) {
  const { data, error, isPending, refetch } = useCustomerTimeline(id);
  const [shown, setShown] = useState(PAGE);
  if (isPending) return <Skeleton className="h-96" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/customers/:id/timeline"
        onRetry={() => refetch()}
        className="py-10"
      />
    );
  if (data.length === 0) return <EmptyState title="No activity yet" className="py-10" />;
  return (
    <>
      <ol className="-my-2 divide-y">
        {data.slice(0, shown).map((e) => {
          const { icon: Icon, tone } = KIND[e.kind];
          return (
            <li key={e.id} className="flex items-start gap-3 py-2.5">
              <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", tone)}>
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  {e.href ? (
                    <Link href={e.href} className="font-medium hover:underline">
                      {e.title}
                    </Link>
                  ) : (
                    <span className="font-medium">{e.title}</span>
                  )}
                </p>
                {e.detail && <p className="truncate text-xs text-muted-foreground">{e.detail}</p>}
              </div>
              <div className="shrink-0 text-right">
                {e.points !== null && (
                  <p
                    className={cn(
                      "text-sm font-medium tabular",
                      e.points > 0 ? "text-emerald-700 dark:text-emerald-400" : "",
                    )}
                  >
                    {e.points > 0 ? "+" : "−"}
                    {formatNumber(Math.abs(e.points))} pts
                  </p>
                )}
                <p
                  className="text-xs text-muted-foreground"
                  title={new Date(e.at).toLocaleString()}
                >
                  {relativeTime(e.at, now)}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {data.length > shown && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-2 w-full"
          onClick={() => setShown((n) => n + PAGE)}
        >
          Show {Math.min(PAGE, data.length - shown)} more of {data.length - shown}
        </Button>
      )}
    </>
  );
}

/* ---------- Consent ---------- */

function Consent({
  customer,
  onWithdraw,
}: {
  customer: Customer;
  onWithdraw: (c: ConsentChannel) => void;
}) {
  const can = useCanWrite("customers");
  const history = [...customer.consentHistory].reverse();
  return (
    <Panel title="Marketing consent">
      <ul className="-my-1.5 divide-y">
        {CHANNELS.map(({ id, label, icon: Icon }) => {
          const on = customer.consent[id];
          const unavailable = id === "email" && !customer.contact.email;
          return (
            <li key={id} className="flex items-center gap-3 py-2 text-sm">
              <Icon className="size-4 text-muted-foreground" />
              <span className="flex-1">
                {label}
                <span
                  className={cn(
                    "block text-xs",
                    on ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground",
                  )}
                >
                  {unavailable ? "No email on file" : on ? "Opted in" : "Not opted in"}
                </span>
              </span>
              {on && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!can.allowed}
                  onClick={() => onWithdraw(id)}
                >
                  Record opt-out
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {!can.allowed && <p className="mt-2 text-xs text-muted-foreground">{can.reason}</p>}
      <p className="mt-3 text-xs text-muted-foreground">
        Only the customer can opt in, from a campaign page or the app. Staff can record an opt-out
        when a customer asks in person.
      </p>
      {history.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            History · {history.length} change{history.length === 1 ? "" : "s"}
          </summary>
          <ol className="mt-2 space-y-1.5">
            {history.map((e) => (
              <li key={e.id} className="text-xs">
                <span className="font-medium">
                  {e.granted ? "Opted in" : "Opted out"} ·{" "}
                  {CHANNELS.find((c) => c.id === e.channel)?.label}
                </span>
                <span className="block text-muted-foreground">
                  {formatDate(e.at)} · {e.source}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </Panel>
  );
}

function WithdrawDialog({
  customer,
  channel,
  onClose,
}: {
  customer: Customer;
  channel: ConsentChannel | null;
  onClose: () => void;
}) {
  const withdraw = useWithdrawConsent();
  const [note, setNote] = useState("");
  const label = CHANNELS.find((c) => c.id === channel)?.label;
  return (
    <Dialog
      open={!!channel}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setNote("");
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Stop {label} offers to {customer.label}?
          </DialogTitle>
          <DialogDescription>
            They won’t get marketing messages on {label} again unless they opt back in themselves.
            Service messages, like a reward being ready, still go out.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="optout-note">Note (optional)</Label>
          <Input
            id="optout-note"
            value={note}
            maxLength={120}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Asked at the Corner Café counter"
          />
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            disabled={withdraw.isPending}
            onClick={() =>
              channel &&
              withdraw.mutate(
                { id: customer.id, channel, note: note.trim() },
                {
                  onSuccess: () => {
                    onClose();
                    setNote("");
                  },
                },
              )
            }
          >
            Record opt-out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Points adjustment ---------- */

function AdjustDialog({
  customer,
  open,
  onOpenChange,
}: {
  customer: Customer;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const adjust = useAdjustPoints();
  const balance = customer.loyalty?.balance ?? 0;
  const form = useForm<PointsAdjustmentInput, unknown, PointsAdjustmentParsed>({
    resolver: zodResolver(PointsAdjustmentInput),
    defaultValues: { direction: "add", points: 50, reason: "" },
    mode: "onTouched",
  });
  const { control, register, handleSubmit, formState, reset, setError } = form;
  const errors = formState.errors;
  const v = useWatch({ control });
  const n = Number(v.points) || 0;
  const after = balance + (v.direction === "remove" ? -n : n);
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) reset();
  };
  const submit = handleSubmit((input) => {
    if (input.direction === "remove" && input.points > balance) {
      setError("points", { message: `Only ${formatNumber(balance)} points available` });
      return;
    }
    adjust.mutate({ id: customer.id, input }, { onSuccess: () => close(false) });
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust points for {customer.label}</DialogTitle>
          <DialogDescription>
            Adds one entry to the points ledger with your name and reason. Existing entries are
            never edited, so this can be reversed only by another adjustment.
          </DialogDescription>
        </DialogHeader>
        <form id="adjust-form" onSubmit={submit} noValidate className="space-y-4">
          <Controller
            control={control}
            name="direction"
            render={({ field }) => (
              <RadioGroup
                value={field.value}
                onValueChange={(x) => field.onChange(String(x))}
                aria-label="Add or remove"
                className="grid grid-cols-2 gap-2"
              >
                {(
                  [
                    ["add", "Add points", Plus],
                    ["remove", "Remove points", Minus],
                  ] as const
                ).map(([val, label, Icon]) => (
                  <label
                    key={val}
                    className="flex cursor-pointer items-center gap-2 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
                  >
                    <RadioGroupItem value={val} aria-label={label} />
                    <Icon className="size-3.5 text-muted-foreground" />
                    {label}
                  </label>
                ))}
              </RadioGroup>
            )}
          />
          <div className="space-y-1.5">
            <Label htmlFor="adj-points">Points</Label>
            <Input
              id="adj-points"
              type="number"
              min={1}
              className="w-36"
              {...register("points")}
              aria-invalid={!!errors.points}
            />
            <FieldError message={errors.points?.message} />
            <p className={cn("text-xs", after < 0 ? "text-destructive" : "text-muted-foreground")}>
              Balance {formatNumber(balance)} → {formatNumber(after)} pts
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="adj-reason">Reason</Label>
            <Textarea
              id="adj-reason"
              rows={2}
              placeholder="e.g. Checkpoint scan failed during the outage on Friday"
              {...register("reason")}
              aria-invalid={!!errors.reason}
            />
            <FieldError message={errors.reason?.message} />
            <p className="text-xs text-muted-foreground">Shown in the ledger and audit log.</p>
          </div>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button type="submit" form="adjust-form" disabled={adjust.isPending}>
            {adjust.isPending ? "Saving…" : "Save adjustment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Page ---------- */

export function CustomerDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  const { data: c, error, isPending, refetch } = useCustomer(id);
  const canPoints = useCanWrite("loyalty");
  const [adjusting, setAdjusting] = useState(false);
  const [withdrawing, setWithdrawing] = useState<ConsentChannel | null>(null);
  // Demo data is pinned to its own "today"; live data uses the clock at page load.
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;

  const back = (
    <Link
      href="/dashboard/customers"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Customers
    </Link>
  );

  if (isPending)
    return (
      <div className="space-y-5">
        {back}
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-96" />
      </div>
    );

  if (error || !c) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<UserRound />} title="Customer not found" className="py-16">
            They may belong to another organisation, or have asked for their data to be deleted.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/customers/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }

  const tierProgress =
    c.loyalty && c.nextTier
      ? c.loyalty.earned / (c.loyalty.earned + c.nextTier.pointsNeeded)
      : c.loyalty
        ? 1
        : 0;

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
            {initials(c.label)}
          </span>
          <div className="min-w-0 space-y-1">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
              {c.label} <TierBadge loyalty={c.loyalty} /> <ActivityBadge activity={c.activity} />
              {demo && <DemoBadge />}
            </h1>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{c.id}</span> · customer since {formatDate(c.firstSeenAt)}{" "}
              · last active {relativeTime(c.lastActiveAt, now)}
            </p>
          </div>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <Button size="sm" disabled={!canPoints.allowed} onClick={() => setAdjusting(true)}>
            <Coins /> Adjust points
          </Button>
          {!canPoints.allowed && (
            <p className="max-w-xs text-xs text-muted-foreground sm:text-right">
              {canPoints.reason}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Points balance"
          value={c.loyalty ? formatNumber(c.loyalty.balance) : "—"}
          sub={c.loyalty ? "Available to spend" : "Not a loyalty member yet"}
        />
        <Stat
          label="Points earned"
          value={c.loyalty ? formatNumber(c.loyalty.earned) : "—"}
          sub={
            c.loyalty ? (
              <>
                <div className="my-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${Math.min(100, tierProgress * 100)}%` }}
                  />
                </div>
                {c.nextTier
                  ? `${formatNumber(c.nextTier.pointsNeeded)} more for ${c.nextTier.name}`
                  : "Top tier"}
              </>
            ) : (
              "Counts towards tiers"
            )
          }
        />
        <Stat
          label="Verified actions"
          value={formatNumber(c.counts.verifiedActions)}
          sub="Checkpoints and visits confirmed"
        />
        <Stat
          label="Rewards and coupons"
          value={formatNumber(c.counts.rewardsClaimed + c.counts.couponsRedeemed)}
          sub={`${plural(c.counts.rewardsClaimed, "reward")} · ${plural(c.counts.couponsRedeemed, "coupon")}`}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel title="Activity">
          <Timeline id={c.id} now={now} />
        </Panel>
        <div className="space-y-4">
          <Panel title="Contact">
            <dl className="divide-y text-sm">
              <div className="grid grid-cols-[4.5rem_1fr] gap-2 py-1.5">
                <dt className="text-muted-foreground">Phone</dt>
                <dd className="font-mono text-xs leading-5">{c.contact.phone ?? "—"}</dd>
              </div>
              <div className="grid grid-cols-[4.5rem_1fr] gap-2 py-1.5">
                <dt className="text-muted-foreground">Email</dt>
                <dd className="font-mono text-xs leading-5">{c.contact.email ?? "Not provided"}</dd>
              </div>
            </dl>
            <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-3 shrink-0" />
              Contact details are masked by the API. Full details need the customer-data permission,
              and every view is logged.
            </p>
          </Panel>
          <Consent customer={c} onWithdraw={setWithdrawing} />
        </div>
      </div>

      <AdjustDialog customer={c} open={adjusting} onOpenChange={setAdjusting} />
      <WithdrawDialog customer={c} channel={withdrawing} onClose={() => setWithdrawing(null)} />
    </div>
  );
}
