"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock,
  Unplug,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { relativeTime } from "@/lib/dashboard/format";
import { useAllDeliveries, useApiKeys, useWebhooks } from "@/lib/dashboard/integration-queries";
import {
  CATEGORY_LABEL,
  integrationById,
  type Integration,
} from "@/lib/dashboard/integrations-catalog";
import { Panel } from "../overview/panels";
import { formatDateTime } from "../settings/audit-shared";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { DeliveryBadge, KeyStateBadge, keyState } from "./shared";
import { ConnectionBadge, Logo, connectionLine, useConnection } from "./status";

const SHOWN = 25;

function KeyActivity({ now }: { now: number }) {
  const { data, error, isPending, refetch } = useApiKeys();
  if (isPending) return <Skeleton className="h-40" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/api-keys"
        onRetry={() => refetch()}
        className="py-10"
      />
    );
  const rows = [...data].sort(
    (a, b) => Date.parse(b.lastUsedAt ?? "1970") - Date.parse(a.lastUsedAt ?? "1970"),
  );
  if (rows.length === 0)
    return (
      <EmptyState className="py-10" title="No keys yet">
        Activity shows here once a system starts calling the API with a key.
      </EmptyState>
    );
  return (
    <div className="-m-4 overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Key</TableHead>
            <TableHead>Last request</TableHead>
            <TableHead className="pr-4">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((k) => (
            <TableRow key={k.id}>
              <TableCell className="pl-4">
                <span className="block text-sm">{k.name}</span>
                <code className="block font-mono text-xs text-muted-foreground">{k.prefix}…</code>
              </TableCell>
              <TableCell className="text-sm whitespace-nowrap">
                {k.lastUsedAt ? (
                  <span title={formatDateTime(k.lastUsedAt)}>
                    {relativeTime(k.lastUsedAt, now)}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Never used</span>
                )}
              </TableCell>
              <TableCell className="pr-4">
                <KeyStateBadge state={keyState(k, now)} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function DeliveryHistory({ now }: { now: number }) {
  const hooks = useWebhooks();
  const all = useAllDeliveries(hooks.data);
  if (hooks.isPending || (hooks.data?.length && all.isPending))
    return <Skeleton className="h-40" />;
  const error = hooks.error ?? all.error;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/webhooks/:id/deliveries"
        onRetry={() => hooks.refetch()}
        className="py-10"
      />
    );
  const byId = new Map((hooks.data ?? []).map((e) => [e.id, e]));
  const rows = all.data.slice(0, SHOWN);
  if (rows.length === 0)
    return (
      <EmptyState className="py-10" title="Nothing sent yet">
        Deliveries show here once an endpoint receives its first event.
      </EmptyState>
    );
  return (
    <div className="-m-4 overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Event</TableHead>
            <TableHead>Endpoint</TableHead>
            <TableHead>Result</TableHead>
            <TableHead className="pr-4">When</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((d) => {
            const e = byId.get(d.endpointId);
            return (
              <TableRow key={d.id}>
                <TableCell className="pl-4 font-mono text-xs">{d.event}</TableCell>
                <TableCell className="max-w-56 truncate text-sm">
                  {e ? (
                    <Link href={`/dashboard/api/webhooks/${e.id}`} className="hover:underline">
                      {e.description ?? new URL(e.url).host}
                    </Link>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <DeliveryBadge status={d.status} />
                    {d.responseCode !== null && (
                      <span className="text-xs text-muted-foreground">HTTP {d.responseCode}</span>
                    )}
                  </span>
                </TableCell>
                <TableCell className="pr-4 text-sm whitespace-nowrap" title={formatDateTime(d.at)}>
                  {relativeTime(d.at, now)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {all.data.length > SHOWN && (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          Showing the latest {SHOWN} of {all.data.length}. Open an endpoint for its full history.
        </p>
      )}
    </div>
  );
}

function Overview({ i }: { i: Integration }) {
  const soon = i.availability === "coming_soon";
  return (
    <>
      <Panel title={soon ? "Planned scope" : "What it does"}>
        {i.capabilities.length > 0 ? (
          <ul className="space-y-2 text-sm">
            {i.capabilities.map((c) => (
              <li key={c} className="flex items-start gap-2">
                {soon ? (
                  <Clock className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
                )}
                {c}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{i.scopeNote}</p>
        )}
        {soon && i.capabilities.length > 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            Planned, not built. The final scope may change before release.
          </p>
        )}
      </Panel>
      {i.dataFlows.length > 0 && (
        <Panel title={soon ? "Data it would share" : "Data it shares"}>
          <ul className="space-y-2 text-sm">
            {i.dataFlows.map((f) => (
              <li key={f.what} className="flex items-start gap-2">
                {f.direction === "in" ? (
                  <ArrowDownLeft className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span>
                  <span className="text-xs text-muted-foreground">
                    {f.direction === "in" ? "Into Engage OS: " : "Out of Engage OS: "}
                  </span>
                  {f.what}
                </span>
              </li>
            ))}
          </ul>
          {i.category !== "developer" && (
            <p className="mt-3 text-xs text-muted-foreground">
              Messages and customer data would only go to people with the matching consent recorded
              in Engage OS.
            </p>
          )}
        </Panel>
      )}
    </>
  );
}

export function IntegrationDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const i = integrationById(id);

  const back = (
    <Link
      href="/dashboard/integrations"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Integrations
    </Link>
  );

  if (!i)
    return (
      <div className="space-y-5">
        {back}
        <StatePanel icon={<Unplug />} title="Integration not found" className="py-16">
          There’s no integration at this address.
        </StatePanel>
      </div>
    );

  return <Detail i={i} now={now} demo={demo} back={back} />;
}

function Detail({
  i,
  now,
  demo,
  back,
}: {
  i: Integration;
  now: number;
  demo: boolean;
  back: React.ReactNode;
}) {
  const c = useConnection(i, now);
  const line = connectionLine(c);
  const soon = i.availability === "coming_soon";

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <Logo i={i} size="lg" />
          <div className="min-w-0 space-y-1">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
              {i.name} <ConnectionBadge c={c} /> {demo && !soon && <DemoBadge />}
            </h1>
            <p className="text-sm text-muted-foreground">
              {CATEGORY_LABEL[i.category]} · {i.summary}
            </p>
            {line && <p className="text-xs text-muted-foreground">{line}</p>}
          </div>
        </div>
        {i.configureHref && (
          <Button size="sm" nativeButton={false} render={<Link href={i.configureHref} />}>
            {c.kind === "not_set_up" ? "Set up" : "Configure"} <ArrowRight />
          </Button>
        )}
      </div>

      {soon && (
        <div className="rounded-lg border bg-muted/40 p-3 text-sm">
          <p className="font-medium">Not available yet</p>
          <p className="text-muted-foreground">
            This connector is being built, so it can’t be connected or configured yet. It will
            appear as available here when it ships.
          </p>
          {i.meanwhile && (
            <p className="mt-2">
              {i.meanwhile.text}{" "}
              <Link href={i.meanwhile.href} className="font-medium text-primary hover:underline">
                See how
              </Link>
            </p>
          )}
        </div>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {soon ? (
            <Overview i={i} />
          ) : (
            <Panel
              title={
                i.id === "api" ? "Sync history: key activity" : "Sync history: recent deliveries"
              }
            >
              {i.id === "api" ? <KeyActivity now={now} /> : <DeliveryHistory now={now} />}
            </Panel>
          )}
        </div>
        <div className="space-y-3">{!soon && <Overview i={i} />}</div>
      </div>
    </div>
  );
}
