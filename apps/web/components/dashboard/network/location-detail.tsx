"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  Gift,
  Map as MapIcon,
  MapPin,
  Megaphone,
  Pencil,
  Power,
  PowerOff,
  QrCode,
  Ticket,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { LocationActivity, LocationSummary } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatNumber, relativeTime } from "@/lib/dashboard/format";
import { useBusinesses, useLocation, useSetLocationStatus } from "@/lib/dashboard/network-queries";
import { useLocationActivity } from "@/lib/dashboard/place-queries";
import { cap, LinkList } from "../link-list";
import { Panel } from "../overview/panels";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { LocationFormSheet } from "./location-form";
import { Coordinates, Measured, NetworkStatusBadge, mapUrl } from "./shared";
import { PlaceCustomersPanel } from "./place-customers";

function Stat({
  label,
  sub,
  children,
}: {
  label: string;
  sub?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{children}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

/** Recent customer events here (reward pickups or coupon uses), newest first. */
function EventList({
  title,
  icon,
  total,
  empty,
  now,
  items,
}: {
  title: string;
  icon: React.ReactNode;
  total: number;
  empty: string;
  now: number;
  items: {
    key: string;
    what: { href: string; name: string };
    detail?: string;
    customer: { id: string; label: string } | null;
    at: string;
  }[];
}) {
  return (
    <Panel title={`${title} · ${formatNumber(total)}`}>
      {items.length === 0 ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
          {icon}
          <span>{empty}</span>
        </p>
      ) : (
        <>
          <ul className="-my-1.5 divide-y">
            {items.map((i) => (
              <li key={i.key} className="flex items-center gap-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  <Link href={i.what.href} className="font-medium hover:underline">
                    {i.what.name}
                  </Link>
                  {i.detail && <span className="text-xs text-muted-foreground"> · {i.detail}</span>}
                </span>
                {i.customer ? (
                  <Link
                    href={`/dashboard/customers/${i.customer.id}`}
                    className="shrink-0 text-xs hover:underline"
                  >
                    {i.customer.label}
                  </Link>
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">No member code</span>
                )}
                <span className="w-20 shrink-0 text-right text-xs text-muted-foreground">
                  {relativeTime(i.at, now)}
                </span>
              </li>
            ))}
          </ul>
          {total > items.length && (
            <p className="mt-3 text-xs text-muted-foreground">
              Showing the latest {items.length} of {formatNumber(total)}.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

function Activity({ l, a, now }: { l: LocationSummary; a: LocationActivity; now: number }) {
  return (
    <div className="grid items-start gap-3 lg:grid-cols-3">
      <div className="space-y-3 lg:col-span-2">
        <LinkList
          title="Campaigns here"
          icon={<Megaphone />}
          items={l.campaigns.map((c) => ({
            key: c.id,
            href: `/dashboard/campaigns/${c.id}`,
            name: c.name,
            meta: (
              <>
                <span className="font-medium text-foreground tabular">
                  {formatNumber(c.verifiedVisits)}
                </span>{" "}
                verified visits
              </>
            ),
          }))}
          empty="Not part of any campaign yet."
        />
        <div className="grid items-start gap-3 md:grid-cols-2">
          <LinkList
            title="QR codes"
            icon={<QrCode />}
            action={
              <Link
                href={`/dashboard/qr?location=${l.id}`}
                className="text-xs font-medium text-primary hover:underline"
              >
                Open in Smart QR
              </Link>
            }
            items={a.qrCodes.map((q) => ({
              key: q.id,
              href: `/dashboard/qr/${q.id}`,
              name: q.name,
              meta: `${q.scans === null ? "—" : formatNumber(q.scans)} scans · ${q.status}`,
            }))}
            empty={
              <>
                No QR codes point here.{" "}
                <Link href="/dashboard/qr" className="text-primary hover:underline">
                  Create one in Smart QR
                </Link>
                .
              </>
            }
          />
          <LinkList
            title="Hunt checkpoints"
            icon={<MapIcon />}
            items={a.checkpoints.map((c) => ({
              key: `${c.hunt.id}:${c.id}`,
              href: `/dashboard/treasure-hunts/${c.hunt.id}`,
              name: c.name,
              meta: `${c.hunt.name} · ${formatNumber(c.points)} pts`,
            }))}
            empty="No treasure hunt has a checkpoint here."
          />
        </div>
        <EventList
          title="Reward pickups"
          icon={<Gift />}
          total={a.pickups.total}
          empty="No rewards have been picked up here yet."
          now={now}
          items={a.pickups.items.map((p) => ({
            key: p.id,
            what: { href: `/dashboard/rewards/${p.reward.id}`, name: p.reward.name },
            detail: p.verifiedBy ? `confirmed by ${p.verifiedBy}` : undefined,
            customer: p.customer,
            at: p.redeemedAt,
          }))}
        />
        <EventList
          title="Coupon uses"
          icon={<Ticket />}
          total={a.couponUses.total}
          empty="No coupons have been used here yet."
          now={now}
          items={a.couponUses.items.map((u) => ({
            key: `${u.coupon.id}:${u.code}`,
            what: { href: `/dashboard/coupons/${u.coupon.id}`, name: u.coupon.name },
            detail: u.code,
            customer: u.customer,
            at: u.redeemedAt,
          }))}
        />
      </div>
      <div className="space-y-3">
        <Panel title="Address">
          <div className="space-y-1 text-sm">
            <p>{l.address ?? "No address"}</p>
            <Coordinates l={l} />
            {!mapUrl(l) && (
              <p className="text-xs text-muted-foreground">
                Add coordinates so this location appears on campaign maps.
              </p>
            )}
            <p className="pt-1 text-xs text-muted-foreground">Time zone: {l.timezone}</p>
          </div>
        </Panel>
        <PlaceCustomersPanel customers={a.customers} now={now} />
        <LinkList
          title="Rewards to pick up here"
          icon={<Gift />}
          items={a.rewards.map((r) => ({
            key: r.id,
            href: `/dashboard/rewards/${r.id}`,
            name: r.name,
            meta: cap(r.status),
          }))}
          empty="No pickup reward lists this location."
        />
        <Panel title="Staff">
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Users className="mt-0.5 size-4 shrink-0" />
            <span>
              {formatNumber(l.stats.staff)} staff can confirm visits and pickups here. Staff are
              managed under{" "}
              <Link href="/dashboard/team" className="text-primary hover:underline">
                Team
              </Link>
              .
            </span>
          </p>
        </Panel>
      </div>
    </div>
  );
}

export function LocationDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  // Demo data is pinned to its own "today"; live data uses the clock at page load.
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const { data: l, error, isPending, refetch } = useLocation(id);
  const activity = useLocationActivity(id);
  const businesses = useBusinesses({
    q: "",
    status: "all",
    category: "all",
    page: 1,
    pageSize: 100,
  });
  const setStatus = useSetLocationStatus();
  const can = useCanWrite("locations");
  const [editing, setEditing] = useState(false);

  const back = (
    <Link
      href="/dashboard/locations"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Locations
    </Link>
  );

  if (isPending) {
    return (
      <div className="space-y-5">
        {back}
        <div className="space-y-2">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-3 w-40" />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error || !l) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<MapPin />} title="Location not found" className="py-16">
            It may have been removed, or it belongs to another organisation.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/locations/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }

  const businessOptions = (businesses.data?.items ?? [])
    .filter((b) => b.status !== "archived" || b.id === l.businessId)
    .map((b) => ({ id: b.id, name: b.name }));
  const a = activity.data;

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-lg border bg-muted/50">
            <MapPin className="size-5 text-muted-foreground" />
          </span>
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
              {l.name} <NetworkStatusBadge status={l.status} /> {demo && <DemoBadge />}
            </h1>
            <p className="text-sm text-muted-foreground">
              <Link href={`/dashboard/businesses/${l.businessId}`} className="hover:underline">
                {l.businessName}
              </Link>
              {l.address && <> · {l.address}</>}
            </p>
          </div>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed || setStatus.isPending}
              onClick={() =>
                setStatus.mutate({
                  id: l.id,
                  status: l.status === "active" ? "inactive" : "active",
                })
              }
            >
              {l.status === "active" ? <PowerOff /> : <Power />}
              {l.status === "active" ? "Deactivate" : "Reactivate"}
            </Button>
          </div>
          {!can.allowed && <p className="text-xs text-muted-foreground">{can.reason}</p>}
        </div>
      </div>

      {l.status === "inactive" && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">
          This location is inactive. Its history stays here; reactivate it to use it in campaigns
          again.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Verified visits · 30d" sub="Confirmed by staff, code or receipt">
          <Measured value={l.stats.verifiedVisits30d} />
        </Stat>
        <Stat label="QR scans · 30d" sub="A scan alone never counts as a visit">
          <Measured value={l.stats.qrScans30d} />
        </Stat>
        <Stat label="Customers seen" sub="Picked up a reward or used a coupon">
          {a ? formatNumber(a.customers.total) : "—"}
        </Stat>
        <Stat label="QR checkpoints" sub={`${formatNumber(l.stats.staff)} staff on site`}>
          {formatNumber(l.stats.checkpoints)}
        </Stat>
      </div>

      {activity.isPending ? (
        <div className="grid gap-3 lg:grid-cols-3">
          <Skeleton className="h-64 lg:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      ) : activity.error ? (
        <QueryErrorState
          error={activity.error}
          endpoint="GET /api/v1/locations/:id/activity"
          onRetry={() => activity.refetch()}
          className="py-12"
        />
      ) : (
        <Activity l={l} a={activity.data} now={now} />
      )}

      <LocationFormSheet
        open={editing}
        onOpenChange={setEditing}
        location={l}
        businesses={businessOptions}
      />
    </div>
  );
}
