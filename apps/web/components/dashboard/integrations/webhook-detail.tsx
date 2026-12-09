"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Lock, Send, Unplug } from "lucide-react";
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
import type { WebhookDelivery, WebhookEndpoint, WebhookEvent } from "@/lib/dashboard/contracts";
import { AUTO_DISABLE_AFTER } from "@/lib/dashboard/demo-integrations";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, relativeTime } from "@/lib/dashboard/format";
import {
  useDeleteWebhook,
  useDeliveries,
  useRotateSecret,
  useSendTest,
  useSetWebhookStatus,
  useUpdateWebhook,
  useWebhook,
} from "@/lib/dashboard/integration-queries";
import { cn } from "@/lib/utils";
import { Panel } from "../overview/panels";
import { FilterSelect } from "../rewards/shared";
import { formatDateTime } from "../settings/audit-shared";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { DeliveryBadge, EVENTS, EndpointBadge, SecretReveal, WebhookForm } from "./shared";

const STATUS_ITEMS = [
  { value: "all", label: "All deliveries" },
  { value: "failed", label: "Failed" },
  { value: "succeeded", label: "Delivered" },
  { value: "pending", label: "Queued" },
  { value: "not_sent", label: "Not sent" },
];

function EditDialog({
  e,
  open,
  onOpenChange,
}: {
  e: WebhookEndpoint;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const update = useUpdateWebhook(e.id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit endpoint</DialogTitle>
          <DialogDescription>
            Changes apply to events from now on. Deliveries already queued keep their old URL.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <WebhookForm
            initial={e}
            submitLabel="Save changes"
            pending={update.isPending}
            onSubmit={(v) => update.mutate(v, { onSuccess: () => onOpenChange(false) })}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RotateDialog({
  e,
  open,
  onOpenChange,
}: {
  e: WebhookEndpoint;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const rotate = useRotateSecret(e.id);
  const [secret, setSecret] = useState<string | null>(null);
  const close = (v: boolean) => {
    onOpenChange(v);
    if (!v) setSecret(null);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{secret ? "New signing secret" : "Rotate the signing secret?"}</DialogTitle>
          <DialogDescription>
            {secret
              ? "Update your receiver with this secret. Requests are signed with both the old and new secret for the next 24 hours, so nothing breaks while you switch."
              : "Do this if the secret may have leaked. For 24 hours each request carries signatures from both secrets; after that only the new one works."}
          </DialogDescription>
        </DialogHeader>
        {secret ? (
          <>
            <SecretReveal secret={secret} what="signing secret" />
            <DialogFooter>
              <DialogClose render={<Button />}>I’ve stored it</DialogClose>
            </DialogFooter>
          </>
        ) : (
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button
              disabled={rotate.isPending}
              onClick={() => rotate.mutate(undefined, { onSuccess: (r) => setSecret(r.secret) })}
            >
              Rotate secret
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  e,
  open,
  onOpenChange,
}: {
  e: WebhookEndpoint;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const del = useDeleteWebhook(e.id);
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete this endpoint?</DialogTitle>
          <DialogDescription>
            Engage OS stops sending events to <span className="font-mono break-all">{e.url}</span>{" "}
            and its delivery history is removed. To stop it for a while instead, pause it.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            variant="destructive"
            disabled={del.isPending}
            onClick={() =>
              del.mutate(undefined, {
                onSuccess: () => router.push("/dashboard/api?tab=webhooks"),
              })
            }
          >
            Delete endpoint
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TestSender({ e, locked }: { e: WebhookEndpoint; locked?: string }) {
  const send = useSendTest(e.id);
  const [event, setEvent] = useState<WebhookEvent>(e.events[0]);
  const reason =
    locked ?? (e.status !== "active" ? "Turn the endpoint on to send a test." : undefined);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect
          label="Event to test"
          value={e.events.includes(event) ? event : e.events[0]}
          onChange={(v) => setEvent(v as WebhookEvent)}
          items={e.events.map((ev) => ({ value: ev, label: ev }))}
          className="w-56 font-mono text-xs"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!!reason || send.isPending}
          onClick={() => send.mutate(e.events.includes(event) ? event : e.events[0])}
        >
          <Send /> Send test event
        </Button>
      </div>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
    </div>
  );
}

function DeliveryRow({ d, now }: { d: WebhookDelivery; now: number }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/40"
      >
        {open ? (
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="w-40 shrink-0 truncate font-mono text-xs">{d.event}</span>
        <DeliveryBadge status={d.status} />
        <span className="hidden flex-1 truncate text-xs text-muted-foreground sm:block">
          {d.responseCode !== null ? `HTTP ${d.responseCode}` : (d.error ?? "")}
          {d.durationMs !== null ? ` · ${d.durationMs.toLocaleString("en-IN")} ms` : ""}
          {d.attempt > 1 ? ` · attempt ${d.attempt}` : ""}
        </span>
        <span
          className="ml-auto shrink-0 text-xs text-muted-foreground"
          title={formatDateTime(d.at)}
        >
          {relativeTime(d.at, now)}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t bg-muted/20 px-4 py-3 pl-11">
          {d.error && <p className="text-xs">{d.error}</p>}
          <p className="text-xs text-muted-foreground">
            {formatDateTime(d.at)} · delivery <span className="font-mono">{d.id}</span>
          </p>
          <pre className="max-h-72 overflow-auto rounded-md border bg-card p-3 font-mono text-xs">
            {d.payload}
          </pre>
        </div>
      )}
    </li>
  );
}

function Deliveries({ e, now }: { e: WebhookEndpoint; now: number }) {
  const { data, error, isPending, refetch } = useDeliveries(e.id);
  const [status, setStatus] = useState("all");
  const rows = (data ?? []).filter((d) => status === "all" || d.status === status);
  return (
    <Panel
      title="Recent deliveries"
      action={
        <FilterSelect
          label="Filter deliveries"
          value={status}
          onChange={setStatus}
          items={STATUS_ITEMS}
        />
      }
    >
      {isPending ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-9" />
          ))}
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/webhooks/:id/deliveries"
          onRetry={() => refetch()}
          className="py-10"
        />
      ) : rows.length === 0 ? (
        <EmptyState
          className="py-10"
          title={status === "all" ? "Nothing sent yet" : "No deliveries match"}
        >
          {status === "all"
            ? "Deliveries appear here when a subscribed event happens. Send a test to see the format."
            : "Try another filter."}
        </EmptyState>
      ) : (
        <ul className="-m-4 divide-y">
          {rows.map((d) => (
            <DeliveryRow key={d.id} d={d} now={now} />
          ))}
        </ul>
      )}
      <p className="mt-6 text-xs text-muted-foreground">
        Kept for 30 days. Failed deliveries are retried with backoff for up to 24 hours.
      </p>
    </Panel>
  );
}

export function WebhookDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const { data: e, error, isPending, refetch } = useWebhook(id);
  const setStatus = useSetWebhookStatus(id);
  const can = useCanWrite("integrations");
  const locked = can.allowed ? undefined : can.reason;
  const [dialog, setDialog] = useState<"edit" | "rotate" | "delete" | null>(null);
  const toggle = (name: typeof dialog) => (v: boolean) => setDialog(v ? name : null);

  const back = (
    <Link
      href="/dashboard/api?tab=webhooks"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Webhooks
    </Link>
  );

  if (isPending) {
    return (
      <div className="space-y-5">
        {back}
        <Skeleton className="h-8 w-96" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (error || !e) {
    const notFound = !error || (error instanceof ApiError && error.status === 404);
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<Unplug />} title="Endpoint not found" className="py-16">
            It may have been deleted, or it belongs to another organisation.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/webhooks/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {e.description ?? "Webhook endpoint"} <EndpointBadge e={e} /> {demo && <DemoBadge />}
          </h1>
          <p className="font-mono text-xs break-all text-muted-foreground">{e.url}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!!locked} onClick={() => setDialog("edit")}>
            Edit
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!!locked || setStatus.isPending}
            onClick={() => setStatus.mutate(e.status === "active" ? "disabled" : "active")}
          >
            {e.status === "active" ? "Pause" : "Turn on"}
          </Button>
          <Button size="sm" variant="ghost" disabled={!!locked} onClick={() => setDialog("delete")}>
            Delete
          </Button>
        </div>
      </div>
      {locked && <p className="-mt-2 text-xs text-muted-foreground">{locked}</p>}

      {e.status === "disabled" && e.autoDisabled && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-sm">
          <p className="font-medium">
            Turned off after {AUTO_DISABLE_AFTER} failed deliveries in a row.
          </p>
          <p className="text-muted-foreground">
            Events since then weren’t sent. Fix the receiver, then turn it back on and send a test
            to check. Turning it on starts the failure count again.
          </p>
        </div>
      )}
      {e.status === "active" && e.failureStreak >= 3 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <p className="font-medium">{e.failureStreak} deliveries in a row have failed.</p>
          <p className="text-muted-foreground">
            It’s turned off automatically after {AUTO_DISABLE_AFTER}. Open a failed delivery below
            to see what the receiver answered.
          </p>
        </div>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Deliveries e={e} now={now} />
        </div>
        <div className="space-y-3">
          <Panel title="Events">
            <ul className="space-y-2">
              {e.events.map((ev) => (
                <li key={ev}>
                  <span className="block font-mono text-xs">{ev}</span>
                  <span className="block text-xs text-muted-foreground">{EVENTS[ev]}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Send a test">
            <TestSender e={e} locked={locked} />
            <p className="mt-3 text-xs text-muted-foreground">
              {demo
                ? "In demo mode nothing is sent; the delivery list shows the body that would be signed."
                : 'Sends a sample event marked "test": true. It doesn’t count towards the failure limit.'}
            </p>
          </Panel>
          <Panel title="Signing secret">
            <div className="space-y-2 text-sm">
              <code className="block font-mono text-xs">{e.secretPrefix}…</code>
              <p className="text-xs text-muted-foreground">
                {e.secretRotatedAt
                  ? `Rotated ${formatDate(e.secretRotatedAt)}.`
                  : `Created ${formatDate(e.createdAt)}.`}{" "}
                The full secret was shown once and can’t be shown again.
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={!!locked}
                onClick={() => setDialog("rotate")}
              >
                Rotate secret
              </Button>
            </div>
          </Panel>
          <p className={cn("flex items-start gap-1.5 text-xs text-muted-foreground")}>
            <Lock className="mt-0.5 size-3.5 shrink-0" />
            Engage OS only sends to https addresses on the public internet, and checks the address
            again before each delivery.
          </p>
        </div>
      </div>

      <EditDialog e={e} open={dialog === "edit"} onOpenChange={toggle("edit")} />
      <RotateDialog e={e} open={dialog === "rotate"} onOpenChange={toggle("rotate")} />
      <DeleteDialog e={e} open={dialog === "delete"} onOpenChange={toggle("delete")} />
    </div>
  );
}
