"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { AlertTriangle, ArrowLeft, Ban, Building2, RotateCcw, ShieldCheck } from "lucide-react";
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
import {
  usePlatformOrg,
  useReactivateOrg,
  useSecurityEvents,
  useSuspendOrg,
} from "@/lib/admin/admin-queries";
import { SuspendOrgInput, type PlatformOrg } from "@/lib/admin/contracts";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { planById } from "@/lib/dashboard/demo-billing";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { Panel } from "@/components/dashboard/overview/panels";
import { QueryErrorState, StatePanel } from "@/components/dashboard/states";
import { AdminHeader, OrgStatusBadge, SeverityBadge, UsageBar, inr, shortTime } from "./shared";

function SuspendDialog({ o, onClose }: { o: PlatformOrg; onClose: () => void }) {
  const suspend = useSuspendOrg();
  const [reason, setReason] = useState("");
  const [confirmName, setConfirmName] = useState("");
  const parsed = SuspendOrgInput.safeParse({ reason, confirmName });
  const reasonError = parsed.success
    ? null
    : parsed.error.issues.find((i) => i.path[0] === "reason")?.message;
  const nameOk = confirmName.trim() === o.name;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Suspend {o.name}?</DialogTitle>
          <DialogDescription>
            Everyone in the organisation loses dashboard access, its campaigns stop accepting scans
            and its API keys stop working. Data is kept, and you can reactivate it later.
          </DialogDescription>
        </DialogHeader>
        <form
          id="suspend-org"
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!parsed.success || !nameOk) return;
            suspend.mutate({ id: o.id, reason: parsed.data.reason }, { onSuccess: onClose });
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="suspend-reason">Reason</Label>
            <Textarea
              id="suspend-reason"
              rows={3}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-describedby="suspend-reason-help"
            />
            <p id="suspend-reason-help" className="text-xs text-muted-foreground">
              {reason && reasonError
                ? reasonError
                : "The owner sees this, and it’s kept in the security log."}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="suspend-confirm">
              Type <span className="font-semibold">{o.name}</span> to confirm
            </Label>
            <Input
              id="suspend-confirm"
              autoComplete="off"
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
            />
          </div>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            type="submit"
            form="suspend-org"
            variant="destructive"
            disabled={!parsed.success || !nameOk || suspend.isPending}
          >
            {suspend.isPending ? "Suspending…" : "Suspend organisation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReactivateDialog({ o, onClose }: { o: PlatformOrg; onClose: () => void }) {
  const reactivate = useReactivateOrg();
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reactivate {o.name}?</DialogTitle>
          <DialogDescription>
            Members can sign in again, and campaigns and API keys work as before. Billing isn’t
            changed: if payment is still due, the owner is asked to settle it.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            disabled={reactivate.isPending}
            onClick={() => reactivate.mutate(o.id, { onSuccess: onClose })}
          >
            {reactivate.isPending ? "Reactivating…" : "Reactivate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OrgEvents({ o }: { o: PlatformOrg }) {
  const q = useSecurityEvents({ q: "", severity: "all", kind: "all", orgId: o.id });
  if (q.isPending) return <Skeleton className="h-24" />;
  if (q.error) return <p className="text-sm text-muted-foreground">Couldn’t load events.</p>;
  if (q.data.length === 0)
    return <p className="text-sm text-muted-foreground">No security events recorded.</p>;
  return (
    <>
      <ul className="divide-y text-sm">
        {q.data.slice(0, 8).map((e) => (
          <li key={e.id} className="flex items-start gap-2 py-2 first:pt-0 last:pb-0">
            <SeverityBadge severity={e.severity} />
            <span className="min-w-0 flex-1">
              {e.summary}
              <span className="block text-xs text-muted-foreground">
                {shortTime(e.at)} · {e.actor.label}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <Link
        href={`/admin/security?org=${o.id}`}
        className="mt-3 inline-block text-xs text-muted-foreground hover:text-foreground hover:underline"
      >
        All events for this organisation
      </Link>
    </>
  );
}

function Detail({ o }: { o: PlatformOrg }) {
  const can = useCanWrite("platform");
  const [dialog, setDialog] = useState<"suspend" | "reactivate" | null>(null);
  const plan = planById(o.plan);
  const limits: [string, number, number | null][] = [
    ["Locations", o.counts.locations, plan.limits.locations],
    ["Team members", o.counts.members, plan.limits.team],
    ["Active campaigns", o.activeCampaigns, plan.limits.campaigns],
    ["Customers", o.counts.customers, plan.limits.customers],
  ];

  return (
    <div className="space-y-5">
      <Link
        href="/admin/organizations"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Organisations
      </Link>
      <AdminHeader
        title={
          <>
            {o.name} <OrgStatusBadge status={o.status} />
          </>
        }
        description={`${o.type === "festival" ? "Festival" : "Business"} · ${o.city} · ${plan.name} plan · joined ${formatDate(o.createdAt)} · ${o.id}`}
        actions={
          o.status === "suspended" ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              title={can.reason}
              onClick={() => setDialog("reactivate")}
            >
              <RotateCcw /> Reactivate
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="text-destructive"
              disabled={!can.allowed}
              title={can.reason}
              onClick={() => setDialog("suspend")}
            >
              <Ban /> Suspend
            </Button>
          )
        }
      />

      {o.suspension && (
        <div
          role="status"
          className="rounded-lg border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-800 dark:text-rose-200"
        >
          <p className="font-medium">
            Suspended {formatDate(o.suspension.at)} by {o.suspension.by}
          </p>
          <p>{o.suspension.reason}</p>
        </div>
      )}
      {o.flags.map((f) => (
        <div
          key={f.kind}
          className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-900 dark:text-amber-100"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {f.note}
        </div>
      ))}

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(
          [
            ["MRR", o.mrr ? inr(o.mrr) : "—"],
            [
              "Billing",
              { paid: "Paid", trialing: "Trial", past_due: "Past due", cancelled: "Cancelled" }[
                o.billing
              ],
            ],
            ["QR scans · 30d", formatNumber(o.usage.scans)],
            ["Verified actions · 30d", formatNumber(o.usage.verifiedActions)],
            ["Redemptions · 30d", formatNumber(o.usage.redemptions)],
            ["API requests · 30d", formatNumber(o.usage.apiRequests)],
            ["Businesses", formatNumber(o.counts.businesses)],
            ["Last active", formatDate(o.lastActiveAt)],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="grid items-start gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Panel title={`Plan limits · ${plan.name}`}>
            <dl className="space-y-3 text-sm">
              {limits.map(([label, used, max]) => (
                <div key={label}>
                  <div className="mb-1 flex justify-between gap-2">
                    <dt>{label}</dt>
                    <dd
                      className={
                        max !== null && used > max
                          ? "font-medium text-rose-700 dark:text-rose-300"
                          : "text-muted-foreground"
                      }
                    >
                      {formatNumber(used)} of {max === null ? "unlimited" : formatNumber(max)}
                    </dd>
                  </div>
                  {max !== null && <UsageBar used={used} max={max} label={`${label} used`} />}
                </div>
              ))}
            </dl>
          </Panel>
          <Panel title="Recent security events">
            <OrgEvents o={o} />
          </Panel>
        </div>
        <div className="space-y-3">
          <Panel title="Owner">
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Name</dt>
                <dd>{o.owner.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Email</dt>
                <dd className="break-all">{o.owner.email}</dd>
              </div>
            </dl>
          </Panel>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="mt-px size-3.5 shrink-0" />
            Platform admins see counts, not the organisation’s customers. Opening its dashboard
            needs the owner to invite you, like anyone else.
          </p>
        </div>
      </div>
      {dialog === "suspend" && <SuspendDialog o={o} onClose={() => setDialog(null)} />}
      {dialog === "reactivate" && <ReactivateDialog o={o} onClose={() => setDialog(null)} />}
    </div>
  );
}

export function OrganizationDetail() {
  const { id } = useParams<{ id: string }>();
  const q = usePlatformOrg(id);
  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.error)
    return /no organisation/i.test(q.error.message) ? (
      <StatePanel
        icon={<Building2 />}
        title="Organisation not found"
        className="py-16"
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href="/admin/organizations" />}
          >
            All organisations
          </Button>
        }
      >
        It may have been deleted, or the link is wrong.
      </StatePanel>
    ) : (
      <QueryErrorState
        error={q.error}
        endpoint="GET /api/v1/admin/organizations/:id"
        onRetry={() => q.refetch()}
        className="py-16"
      />
    );
  return <Detail o={q.data} />;
}
