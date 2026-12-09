"use client";

import { useState } from "react";
import { Check, Gift, MapPin, ScanLine, TicketPercent, UserCheck, X } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { VisitRequest } from "@/lib/dashboard/contracts";
import {
  useCheckIn,
  useCounterActivity,
  useDecideVisit,
  useLookupCoupon,
  useLookupMember,
  useLookupPickup,
  useRedeemCoupon,
  useRedeemPickup,
  useVisitQueue,
} from "@/lib/dashboard/counter-queries";
import { demoSampleCodes } from "@/lib/dashboard/demo-counter";
import { formatDate } from "@/lib/dashboard/format";
import { useLocations } from "@/lib/dashboard/network-queries";
import { cn } from "@/lib/utils";
import { Pick, timeFmt } from "../automations/shared";
import { discountText } from "../coupons/shared";
import { EmptyState, QueryErrorState, StatePanel } from "../states";
import { DemoBadge } from "../states";
import { useWorkspace } from "../workspace-context";

const TABS = [
  { id: "visits", label: "Visit verification", icon: ScanLine },
  { id: "check-in", label: "Customer check-in", icon: UserCheck },
  { id: "pickup", label: "Reward redemption", icon: Gift },
  { id: "coupon", label: "Coupons", icon: TicketPercent },
] as const;
type Tab = (typeof TABS)[number]["id"];

const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : timeFmt(iso);
};

/** Demo only: codes a customer's phone would show, so the counter can be tried. */
function DemoCodes({
  kind,
  locationId,
  onPick,
}: {
  kind: "pickups" | "members" | "coupons";
  locationId: string;
  onPick: (code: string) => void;
}) {
  const { demo, org } = useWorkspace();
  if (!demo || !org) return null;
  const codes = demoSampleCodes(org.id, locationId)[kind];
  return (
    <div className="rounded-md border border-dashed p-3 text-xs">
      <p className="mb-1.5 flex items-center gap-2 text-muted-foreground">
        <DemoBadge label="Demo" /> Codes a customer’s phone would show
      </p>
      <ul className="flex flex-wrap gap-2">
        {codes.map((c) => (
          <li key={c.code}>
            <button
              type="button"
              onClick={() => onPick(c.code)}
              className="rounded border bg-card px-2 py-1 font-mono hover:bg-muted"
            >
              {c.code}
            </button>{" "}
            <span className="text-muted-foreground">{c.what}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Visits({ locationId, now }: { locationId: string; now: number }) {
  const can = useCanWrite("counter");
  const q = useVisitQueue(locationId);
  const decide = useDecideVisit();
  const [rejecting, setRejecting] = useState<VisitRequest | null>(null);
  const [reason, setReason] = useState("");

  if (q.isPending) return <Skeleton className="h-48" />;
  if (q.error)
    return (
      <QueryErrorState
        error={q.error}
        endpoint="GET /api/v1/counter/visits"
        onRetry={() => q.refetch()}
        className="py-12"
      />
    );
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Customers who scanned a QR code here and are waiting for you to confirm they’re really at
        the counter. Match the six digits on their phone before confirming.
      </p>
      {q.data.length === 0 ? (
        <EmptyState className="py-12" title="Nobody waiting">
          New requests appear here when a customer scans a code that needs staff confirmation.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {q.data.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="rounded-md bg-muted px-2 py-1 font-mono text-base font-semibold tracking-widest tabular-nums">
                {v.code}
              </span>
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">{v.customer.label}</p>
                <p className="text-xs text-muted-foreground">
                  {v.campaign.name}
                  {v.checkpoint && ` · ${v.checkpoint}`} · {ago(v.requestedAt, now)}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!can.allowed || decide.isPending}
                  title={can.reason}
                  onClick={() => {
                    setReason("");
                    setRejecting(v);
                  }}
                >
                  <X /> Reject
                </Button>
                <Button
                  size="sm"
                  disabled={!can.allowed || decide.isPending}
                  title={can.reason}
                  onClick={() =>
                    decide.mutate({
                      id: v.id,
                      customer: v.customer.label,
                      decision: "confirmed",
                      reason: null,
                    })
                  }
                >
                  <Check /> Confirm visit
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {rejecting && (
        <Dialog open onOpenChange={(o) => !o && setRejecting(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Reject {rejecting.customer.label}’s visit?</DialogTitle>
              <DialogDescription>
                They won’t get credit for this visit. The reason is kept for the festival or
                business owner to review.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="reject-reason">Reason</Label>
              <Textarea
                id="reject-reason"
                rows={2}
                maxLength={200}
                placeholder="For example: not at the counter, code didn’t match"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                variant="destructive"
                disabled={reason.trim().length < 3 || decide.isPending}
                onClick={() =>
                  decide.mutate(
                    {
                      id: rejecting.id,
                      customer: rejecting.customer.label,
                      decision: "rejected",
                      reason: reason.trim(),
                    },
                    { onSettled: () => setRejecting(null) },
                  )
                }
              >
                Reject visit
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function CodeForm({
  id,
  label,
  placeholder,
  pending,
  onSubmit,
  value,
  setValue,
  maxLength = 12,
}: {
  maxLength?: number;
  id: string;
  label: string;
  placeholder: string;
  pending: boolean;
  onSubmit: () => void;
  value: string;
  setValue: (v: string) => void;
}) {
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="min-w-48 flex-1 space-y-1.5">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={maxLength}
          placeholder={placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value.toUpperCase())}
          className="font-mono text-base tracking-widest"
        />
      </div>
      <Button type="submit" disabled={pending || value.trim().length < 4}>
        {pending ? "Looking…" : "Look up"}
      </Button>
    </form>
  );
}

function CheckIn({ locationId }: { locationId: string }) {
  const can = useCanWrite("counter");
  const lookup = useLookupMember();
  const checkIn = useCheckIn();
  const [code, setCode] = useState("");
  const c = lookup.data;
  const run = (v = code) => lookup.mutate({ code: v, locationId });

  return (
    <div className="max-w-xl space-y-4">
      <p className="text-sm text-muted-foreground">
        Ask the customer to open their member card in the app, then enter the code under the QR (or
        scan it with a counter scanner, which types it in).
      </p>
      <CodeForm
        id="member-code"
        label="Member code"
        placeholder="M-XXXXXX"
        pending={lookup.isPending}
        value={code}
        setValue={(v) => {
          setCode(v);
          lookup.reset();
        }}
        onSubmit={() => run()}
      />
      <DemoCodes
        kind="members"
        locationId={locationId}
        onPick={(v) => {
          setCode(v);
          run(v);
        }}
      />
      {lookup.error && (
        <p role="alert" className="text-sm text-destructive">
          {lookup.error.message}
        </p>
      )}
      {c && (
        <div className="space-y-3 rounded-lg border bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-lg font-semibold">{c.label}</p>
              <p className="font-mono text-xs text-muted-foreground">{c.memberCode}</p>
            </div>
            {c.tier && (
              <span className="rounded bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                {c.tier}
              </span>
            )}
          </div>
          <dl className="grid grid-cols-3 gap-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Points</dt>
              <dd className="font-semibold tabular-nums">{c.points ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Verified visits</dt>
              <dd className="font-semibold tabular-nums">{c.verifiedVisits}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Last active</dt>
              <dd className="font-semibold">{formatDate(c.lastActiveAt)}</dd>
            </div>
          </dl>
          {c.checkedInToday || checkIn.isSuccess ? (
            <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300">
              <Check className="size-4" /> Checked in here today.
            </p>
          ) : (
            <Button
              disabled={!can.allowed || checkIn.isPending}
              title={can.reason}
              onClick={() =>
                checkIn.mutate({ customerId: c.id, memberCode: c.memberCode, locationId })
              }
            >
              <UserCheck /> {checkIn.isPending ? "Checking in…" : "Check in"}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">
            One check-in per location per day. Points come from the campaign rules and are added by
            the server, not at the counter.
          </p>
        </div>
      )}
    </div>
  );
}

function Pickup({ locationId }: { locationId: string }) {
  const can = useCanWrite("counter");
  const lookup = useLookupPickup();
  const redeem = useRedeemPickup();
  const [code, setCode] = useState("");
  const [confirm, setConfirm] = useState(false);
  const p = lookup.data;
  const run = (v = code) => {
    redeem.reset();
    lookup.mutate({ code: v, locationId });
  };

  return (
    <div className="max-w-xl space-y-4">
      <p className="text-sm text-muted-foreground">
        Enter the pickup code from the customer’s reward screen. Each code works once.
      </p>
      <CodeForm
        id="pickup-code"
        label="Pickup code"
        placeholder="XXXXXX"
        pending={lookup.isPending}
        value={code}
        setValue={(v) => {
          setCode(v);
          lookup.reset();
          redeem.reset();
        }}
        onSubmit={() => run()}
      />
      <DemoCodes
        kind="pickups"
        locationId={locationId}
        onPick={(v) => {
          setCode(v);
          run(v);
        }}
      />
      {lookup.error && (
        <p role="alert" className="text-sm text-destructive">
          {lookup.error.message}
        </p>
      )}
      {p && (
        <div
          className={cn(
            "space-y-3 rounded-lg border bg-card p-4",
            redeem.isSuccess && "border-emerald-500/40 bg-emerald-500/5",
            !redeem.isSuccess && p.problem && "border-amber-500/40 bg-amber-500/5",
          )}
        >
          <div>
            <p className="text-lg font-semibold">{p.claim.reward.name}</p>
            <p className="text-sm text-muted-foreground">
              For {p.claim.customer.label} · claimed {formatDate(p.claim.claimedAt)}
              {p.claim.expiresAt && ` · expires ${formatDate(p.claim.expiresAt)}`}
            </p>
          </div>
          {redeem.isSuccess ? (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
              <Check className="size-4" /> Handed over. Give the customer their reward.
            </p>
          ) : p.problem ? (
            <p role="alert" className="text-sm font-medium text-amber-800 dark:text-amber-200">
              Don’t hand this over. {p.problem}
            </p>
          ) : (
            <Button
              disabled={!can.allowed || redeem.isPending}
              title={can.reason}
              onClick={() => setConfirm(true)}
            >
              <Gift /> Hand over and mark redeemed
            </Button>
          )}
        </div>
      )}
      {confirm && p && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Hand over {p.claim.reward.name}?</DialogTitle>
              <DialogDescription>
                The code is used up once you confirm, and the handover is recorded under your name
                at this location. This can’t be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                disabled={redeem.isPending}
                onClick={() =>
                  redeem.mutate(
                    { code: p.code, locationId, reward: p.claim.reward.name },
                    { onSettled: () => setConfirm(false) },
                  )
                }
              >
                {redeem.isPending ? "Recording…" : "Confirm handover"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Coupon({ locationId }: { locationId: string }) {
  const can = useCanWrite("counter");
  const lookup = useLookupCoupon();
  const redeem = useRedeemCoupon();
  const [code, setCode] = useState("");
  const [member, setMember] = useState("");
  const [confirm, setConfirm] = useState(false);
  const c = lookup.data;
  const run = (v = code) => {
    redeem.reset();
    lookup.mutate({ code: v, locationId });
  };
  const memberMissing = !!c?.needsMember && member.trim().length < 4;

  return (
    <div className="max-w-xl space-y-4">
      <p className="text-sm text-muted-foreground">
        Enter the coupon code the customer shows or reads out. Single-use codes work once; shared
        codes need the customer’s member code.
      </p>
      <CodeForm
        id="coupon-code"
        label="Coupon code"
        placeholder="CODE or CODE-XXXXXX"
        maxLength={32}
        pending={lookup.isPending}
        value={code}
        setValue={(v) => {
          setCode(v);
          lookup.reset();
          redeem.reset();
        }}
        onSubmit={() => run()}
      />
      <DemoCodes
        kind="coupons"
        locationId={locationId}
        onPick={(v) => {
          setCode(v);
          run(v);
        }}
      />
      {lookup.error && (
        <p role="alert" className="text-sm text-destructive">
          {lookup.error.message}
        </p>
      )}
      {c && (
        <div
          className={cn(
            "space-y-3 rounded-lg border bg-card p-4",
            redeem.isSuccess && "border-emerald-500/40 bg-emerald-500/5",
            !redeem.isSuccess && c.problem && "border-amber-500/40 bg-amber-500/5",
          )}
        >
          <div>
            <p className="text-lg font-semibold">{c.coupon.name}</p>
            <p className="text-sm text-muted-foreground">
              {discountText(c.coupon.discount)}
              {c.coupon.validUntil && ` · until ${formatDate(c.coupon.validUntil)}`}
              {c.usesLeft !== null && ` · ${c.usesLeft} uses left`}
            </p>
            <p className="font-mono text-xs text-muted-foreground">{c.code}</p>
          </div>
          {redeem.isSuccess ? (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
              <Check className="size-4" /> Accepted. Take the discount off the bill.
            </p>
          ) : c.problem ? (
            <p role="alert" className="text-sm font-medium text-amber-800 dark:text-amber-200">
              Don’t take this off the bill. {c.problem}
            </p>
          ) : (
            <>
              {c.coupon.discount.minSpend !== null && (
                <p className="text-sm">
                  Check the bill is at least ₹{c.coupon.discount.minSpend} before you accept it.
                </p>
              )}
              {c.needsMember && (
                <div className="space-y-1.5">
                  <Label htmlFor="coupon-member">Customer’s member code</Label>
                  <Input
                    id="coupon-member"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={12}
                    placeholder="M-XXXXXX"
                    value={member}
                    onChange={(e) => setMember(e.target.value.toUpperCase())}
                    className="max-w-48 font-mono tracking-widest"
                  />
                  <p className="text-xs text-muted-foreground">
                    From their member card in the app. Each customer can use this code{" "}
                    {c.coupon.perCustomer === 1 ? "once" : `${c.coupon.perCustomer} times`}.
                  </p>
                </div>
              )}
              <Button
                disabled={!can.allowed || redeem.isPending || memberMissing}
                title={can.reason}
                onClick={() => setConfirm(true)}
              >
                <TicketPercent /> Accept coupon
              </Button>
            </>
          )}
          {redeem.error && (
            <p role="alert" className="text-sm text-destructive">
              {redeem.error.message}
            </p>
          )}
        </div>
      )}
      {confirm && c && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Accept {c.coupon.name}?</DialogTitle>
              <DialogDescription>
                {c.coupon.kind === "single_use"
                  ? "The code is used up once you confirm."
                  : "This counts as one of the customer’s uses."}{" "}
                It’s recorded under your name at this location and can’t be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                disabled={redeem.isPending}
                onClick={() =>
                  redeem.mutate(
                    {
                      code: c.code,
                      locationId,
                      memberCode: c.needsMember ? member.trim() : null,
                      name: c.coupon.name,
                    },
                    { onSettled: () => setConfirm(false) },
                  )
                }
              >
                {redeem.isPending ? "Recording…" : "Confirm"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Activity({ locationId }: { locationId: string }) {
  const q = useCounterActivity(locationId);
  return (
    <section className="space-y-2 rounded-lg border bg-card p-4">
      <h2 className="text-sm font-medium">At this counter today</h2>
      {q.isPending ? (
        <Skeleton className="h-16" />
      ) : q.error ? (
        <p className="text-sm text-muted-foreground">Couldn’t load recent activity.</p>
      ) : q.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {q.data.slice(0, 12).map((e) => (
            <li key={e.id}>
              {e.summary}
              <span className="block text-xs text-muted-foreground">
                {timeFmt(e.at)} · {e.by}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function CounterPage() {
  const { demo, businessId } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? Date.parse("2026-12-07T12:00:00Z") : clock;
  const [tab, setTab] = useState<Tab>("visits");
  const locations = useLocations({ q: "", businessId, status: "active" });
  const [locationId, setLocationId] = useState<string | null>(null);
  const list = locations.data ?? [];
  const current = list.find((l) => l.id === locationId) ?? list[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            Counter {demo && <DemoBadge />}
          </h1>
          <p className="text-sm text-muted-foreground">
            Confirm visits, check customers in, hand over rewards and accept coupons.
          </p>
        </div>
        {list.length > 0 && current && (
          <div className="flex items-center gap-2">
            <MapPin className="size-4 text-muted-foreground" aria-hidden />
            <Pick
              aria-label="Your location"
              value={current.id}
              onChange={setLocationId}
              items={list.map((l) => ({ value: l.id, label: l.name }))}
              className="min-w-56"
            />
          </div>
        )}
      </div>

      {locations.isPending ? (
        <Skeleton className="h-64" />
      ) : locations.error ? (
        <QueryErrorState
          error={locations.error}
          endpoint="GET /api/v1/locations"
          onRetry={() => locations.refetch()}
          className="py-16"
        />
      ) : !current ? (
        <StatePanel icon={<MapPin />} title="No active location" className="py-16">
          The counter works at a location. Ask an owner to add or reactivate one for this business.
        </StatePanel>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-4">
            <nav
              aria-label="Counter"
              className="-mb-px flex gap-1 overflow-x-auto border-b [scrollbar-width:none]"
            >
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-current={t.id === tab ? "page" : undefined}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
                    t.id === tab
                      ? "border-primary font-medium text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  <t.icon className="size-4" /> {t.label}
                </button>
              ))}
            </nav>
            {tab === "visits" ? (
              <Visits key={current.id} locationId={current.id} now={now} />
            ) : tab === "check-in" ? (
              <CheckIn key={current.id} locationId={current.id} />
            ) : tab === "pickup" ? (
              <Pickup key={current.id} locationId={current.id} />
            ) : (
              <Coupon key={current.id} locationId={current.id} />
            )}
          </div>
          <Activity locationId={current.id} />
        </div>
      )}
    </div>
  );
}
