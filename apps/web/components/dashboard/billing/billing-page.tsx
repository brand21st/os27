"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, CalendarClock, CreditCard, ExternalLink, Info, Lock } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  useBilling,
  usePlans,
  useSaveBillingDetails,
  useSetCancel,
  useChangePlan,
} from "@/lib/dashboard/billing-queries";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  BillingDetailsInput,
  type BillingDetailsParsed,
  type BillingOverview,
  type Plan,
  type UsageMetric,
} from "@/lib/dashboard/contracts";
import { USAGE_LABEL } from "@/lib/dashboard/demo-billing";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { Panel } from "../overview/panels";
import { DemoBadge, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import {
  PROVIDER_NOTE,
  SubscriptionBadge,
  isCardExpired,
  formatMoney,
  intervalLabel,
  perInterval,
  planName,
} from "./shared";

const INVOICE_STATUS: Record<BillingOverview["invoices"][number]["status"], string> = {
  paid: "text-emerald-700 dark:text-emerald-300",
  open: "text-red-700 dark:text-red-300",
  void: "text-muted-foreground",
};
const INVOICE_LABEL = { paid: "Paid", open: "Unpaid", void: "Void" } as const;

/* ---------- Banners ---------- */

function Banner({
  tone,
  icon: Icon,
  children,
  action,
}: {
  tone: "red" | "amber" | "blue";
  icon: typeof Info;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  const styles = {
    red: "border-red-500/30 bg-red-500/5",
    amber: "border-amber-500/30 bg-amber-500/5",
    blue: "border-sky-500/30 bg-sky-500/5",
  };
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-lg border p-3 text-sm sm:flex-row sm:items-center",
        styles[tone],
      )}
    >
      <Icon className="size-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

function Banners({
  b,
  plans,
  locked,
  now,
}: {
  b: BillingOverview;
  plans?: Plan[];
  locked?: string;
  now: number;
}) {
  const change = useChangePlan();
  const cancel = useSetCancel();
  const open = b.invoices.find((i) => i.status === "open");
  return (
    <>
      {b.status === "past_due" && (
        <Banner tone="red" icon={AlertTriangle}>
          <p className="font-medium">The last payment didn’t go through.</p>
          <p className="text-muted-foreground">
            {open
              ? `Invoice ${open.number} for ${formatMoney(open.total, open.currency)} is unpaid. `
              : ""}
            {b.paymentMethod
              ? `The ${b.paymentMethod.brand} card ending ${b.paymentMethod.last4} ${isCardExpired(b.paymentMethod, now) ? "has expired" : "was declined"}. `
              : ""}
            Update the card to retry the payment. Plan changes are paused until then.
          </p>
        </Banner>
      )}
      {b.cancelAtPeriodEnd && (
        <Banner
          tone="amber"
          icon={CalendarClock}
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={!!locked || cancel.isPending}
              onClick={() => cancel.mutate(false)}
            >
              Keep subscription
            </Button>
          }
        >
          <p className="font-medium">Your subscription ends on {formatDate(b.currentPeriodEnd)}.</p>
          <p className="text-muted-foreground">
            Everything keeps working until then. After that, campaigns stop accepting scans and the
            dashboard becomes read-only.
          </p>
        </Banner>
      )}
      {b.scheduledChange && (
        <Banner
          tone="blue"
          icon={CalendarClock}
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={!!locked || change.isPending}
              onClick={() => change.mutate({ plan: b.plan, interval: b.interval })}
            >
              Keep current plan
            </Button>
          }
        >
          <p className="font-medium">
            Switching to {planName(plans, b.scheduledChange.plan)},{" "}
            {intervalLabel(b.scheduledChange.interval)} on {formatDate(b.scheduledChange.at)}.
          </p>
          <p className="text-muted-foreground">You keep {planName(plans, b.plan)} until then.</p>
        </Banner>
      )}
    </>
  );
}

/* ---------- Panels ---------- */

function CancelDialog({
  b,
  open,
  onOpenChange,
}: {
  b: BillingOverview;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const cancel = useSetCancel();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel the subscription?</DialogTitle>
          <DialogDescription>
            It stays active until {formatDate(b.currentPeriodEnd)} and won’t renew. You can change
            your mind any time before then. Customer data is kept; nothing is deleted.
            {b.scheduledChange ? " The scheduled plan change will be dropped." : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Keep subscription</DialogClose>
          <Button
            variant="destructive"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(true, { onSuccess: () => onOpenChange(false) })}
          >
            Cancel at period end
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PlanPanel({ b, plan, locked }: { b: BillingOverview; plan?: Plan; locked?: string }) {
  const [confirm, setConfirm] = useState(false);
  const price = plan?.price[b.interval];
  return (
    <Panel title="Current plan" action={<SubscriptionBadge b={b} />}>
      <div className="space-y-4">
        <div>
          <p className="text-lg font-semibold">{plan?.name ?? b.plan}</p>
          {price !== undefined && (
            <p className="text-sm text-muted-foreground">
              {formatMoney(price, plan?.currency)}
              {perInterval(b.interval)} + 18% GST, billed {intervalLabel(b.interval)}
            </p>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Period started</dt>
            <dd>{formatDate(b.currentPeriodStart)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">
              {b.cancelAtPeriodEnd ? "Ends" : "Renews"}
            </dt>
            <dd>{formatDate(b.currentPeriodEnd)}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" nativeButton={false} render={<Link href="/dashboard/billing/plans" />}>
            Compare plans
          </Button>
          {!b.cancelAtPeriodEnd && b.status !== "cancelled" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!!locked}
              onClick={() => setConfirm(true)}
            >
              Cancel subscription
            </Button>
          )}
        </div>
        {locked && <p className="text-xs text-muted-foreground">{locked}</p>}
      </div>
      <CancelDialog b={b} open={confirm} onOpenChange={setConfirm} />
    </Panel>
  );
}

function UsagePanel({ b, plan }: { b: BillingOverview; plan?: Plan }) {
  const keys = Object.keys(USAGE_LABEL) as UsageMetric[];
  return (
    <Panel title="Usage this period" className="lg:col-span-2">
      <ul className="grid gap-4 sm:grid-cols-2">
        {keys.map((k) => {
          const used = b.usage[k];
          const limit = plan?.limits[k] ?? null;
          const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
          const tone =
            limit === null
              ? "bg-primary/60"
              : pct >= 100
                ? "bg-red-500"
                : pct >= 80
                  ? "bg-amber-500"
                  : "bg-primary";
          return (
            <li key={k} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span>{USAGE_LABEL[k]}</span>
                <span className="tabular-nums text-muted-foreground">
                  {formatNumber(used)}{" "}
                  {limit === null ? "· unlimited" : `of ${formatNumber(limit)}`}
                </span>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-muted"
                role="meter"
                aria-label={USAGE_LABEL[k]}
                aria-valuenow={used}
                aria-valuemin={0}
                aria-valuemax={limit ?? undefined}
              >
                <div
                  className={cn("h-full rounded-full", tone)}
                  style={{ width: `${limit === null ? 100 : pct}%` }}
                />
              </div>
              {limit !== null && pct >= 80 && (
                <p className="text-xs text-muted-foreground">
                  {pct >= 100
                    ? "At the limit. New ones are blocked until you upgrade or free some up."
                    : "Close to the limit."}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-xs text-muted-foreground">
        Counted by the API from live records. Limits are checked when something is created, never by
        hiding buttons.
      </p>
    </Panel>
  );
}

function PaymentPanel({ b, demo, now }: { b: BillingOverview; demo: boolean; now: number }) {
  const pm = b.paymentMethod;
  const expired = isCardExpired(pm, now);
  return (
    <Panel title="Payment method">
      <div className="space-y-3">
        {pm ? (
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-md border bg-muted">
              <CreditCard className="size-4" />
            </span>
            <div className="text-sm">
              <p className="font-medium">
                {pm.brand} ending {pm.last4}
              </p>
              <p
                className={cn(
                  "text-xs",
                  expired ? "text-red-700 dark:text-red-300" : "text-muted-foreground",
                )}
              >
                {expired ? "Expired" : "Expires"} {String(pm.expMonth).padStart(2, "0")}/
                {pm.expYear}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No card on file.</p>
        )}
        <Button size="sm" variant="outline" disabled>
          <ExternalLink /> {pm ? "Update card" : "Add a card"}
        </Button>
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Lock className="mt-0.5 size-3 shrink-0" />
          {demo ? PROVIDER_NOTE : "Available once billing ships (Later)."}
        </p>
      </div>
    </Panel>
  );
}

function DetailsForm({ b, locked }: { b: BillingOverview; locked?: string }) {
  const save = useSaveBillingDetails();
  const { register, handleSubmit, reset, formState } = useForm<
    BillingDetailsInput,
    unknown,
    BillingDetailsParsed
  >({
    resolver: zodResolver(BillingDetailsInput),
    defaultValues: {
      legalName: b.details.legalName,
      email: b.details.email,
      taxId: b.details.taxId ?? "",
      address: b.details.address,
    },
    mode: "onTouched",
  });
  const errors = formState.errors;
  return (
    <Panel title="Billing details" className="lg:col-span-2">
      <form
        noValidate
        onSubmit={handleSubmit((v) =>
          save.mutate(v, {
            onSuccess: (r) => reset({ ...r.details, taxId: r.details.taxId ?? "" }),
          }),
        )}
        className="grid gap-4 sm:grid-cols-2"
      >
        <div className="space-y-1.5">
          <Label htmlFor="bill-name">Registered business name</Label>
          <Input id="bill-name" {...register("legalName")} aria-invalid={!!errors.legalName} />
          <FieldError message={errors.legalName?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bill-email">Invoice email</Label>
          <Input
            id="bill-email"
            type="email"
            {...register("email")}
            aria-invalid={!!errors.email}
          />
          <FieldError message={errors.email?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bill-tax">GSTIN (optional)</Label>
          <Input
            id="bill-tax"
            className="font-mono uppercase"
            placeholder="32ABCDE1234F1Z5"
            {...register("taxId")}
            aria-invalid={!!errors.taxId}
          />
          <FieldError message={errors.taxId?.message} />
          <p className="text-xs text-muted-foreground">
            Printed on invoices so you can claim input tax credit.
          </p>
        </div>
        <div className="space-y-1.5 sm:row-span-2">
          <Label htmlFor="bill-address">Billing address</Label>
          <Textarea
            id="bill-address"
            rows={4}
            {...register("address")}
            aria-invalid={!!errors.address}
          />
          <FieldError message={errors.address?.message} />
        </div>
        <div className="flex flex-wrap items-center gap-2 self-end sm:col-span-2">
          <Button
            type="submit"
            size="sm"
            disabled={!!locked || !formState.isDirty || save.isPending}
          >
            Save details
          </Button>
          {formState.isDirty && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => reset()}
              disabled={save.isPending}
            >
              Discard changes
            </Button>
          )}
          <span className="text-xs text-muted-foreground">Applies to the next invoice.</span>
        </div>
      </form>
    </Panel>
  );
}

function Invoices({ b, demo }: { b: BillingOverview; demo: boolean }) {
  return (
    <Panel title="Invoices" className="lg:col-span-3">
      {b.invoices.length === 0 ? (
        <p className="text-sm text-muted-foreground">No invoices yet.</p>
      ) : (
        <div className="-m-4 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Invoice</TableHead>
                <TableHead>Issued</TableHead>
                <TableHead>Period</TableHead>
                <TableHead className="text-right">Before tax</TableHead>
                <TableHead className="text-right">GST</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="pr-4">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {b.invoices.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="pl-4">
                    <span className="block font-mono text-xs">{i.number}</span>
                    <span className="block text-xs text-muted-foreground">{i.description}</span>
                  </TableCell>
                  <TableCell className="text-sm whitespace-nowrap">
                    {formatDate(i.issuedAt)}
                  </TableCell>
                  <TableCell className="text-sm whitespace-nowrap text-muted-foreground">
                    {formatDate(i.periodStart)} – {formatDate(i.periodEnd)}
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums">
                    {formatMoney(i.subtotal, i.currency)}
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums text-muted-foreground">
                    {formatMoney(i.tax, i.currency)}
                  </TableCell>
                  <TableCell className="text-right text-sm font-medium tabular-nums">
                    {formatMoney(i.total, i.currency)}
                  </TableCell>
                  <TableCell className={cn("pr-4 text-sm font-medium", INVOICE_STATUS[i.status])}>
                    {INVOICE_LABEL[i.status]}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="mt-8 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 size-3 shrink-0" />
        {demo
          ? "PDF invoices are issued by the payment provider and open on their page once billing goes live. Demo invoices are examples."
          : "PDF invoices open on the payment provider’s page once billing ships (Later)."}
      </p>
    </Panel>
  );
}

/* ---------- Page ---------- */

export function BillingPage() {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const can = useCanWrite("billing");
  const { data: b, error, isPending, refetch } = useBilling();
  const plans = usePlans();
  const plan = plans.data?.find((p) => p.id === b?.plan);
  const locked = can.allowed ? undefined : can.reason;

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Billing {demo && <DemoBadge />}</span>}
        description="Your plan, what you’re using and past invoices."
      />
      {demo && (
        <p className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          Example plans and prices for the demo, not Engage OS pricing. No card is charged.
        </p>
      )}

      {isPending ? (
        <div className="grid gap-3 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-48 w-full" />
          ))}
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/billing"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : (
        <>
          <Banners b={b} plans={plans.data} locked={locked} now={now} />
          <div className="grid items-start gap-3 lg:grid-cols-3">
            <PlanPanel b={b} plan={plan} locked={locked} />
            <UsagePanel b={b} plan={plan} />
            <PaymentPanel b={b} demo={demo} now={now} />
            <DetailsForm key={JSON.stringify(b.details)} b={b} locked={locked} />
            <Invoices b={b} demo={demo} />
          </div>
        </>
      )}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 size-3.5 shrink-0" />
        Only organisation owners can change the plan or billing details (proposed billing.manage
        permission, checked by the API). Admins can view this page.
      </p>
    </div>
  );
}
