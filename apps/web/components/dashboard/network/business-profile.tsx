"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  Building2,
  Clock,
  Globe,
  Mail,
  MapPin,
  Megaphone,
  Phone,
  Plus,
  Ticket,
  Gift,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import type { BusinessSummary } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatNumber } from "@/lib/dashboard/format";
import { useBusiness, useBusinessAction, useLocations } from "@/lib/dashboard/network-queries";
import { useBusinessActivity } from "@/lib/dashboard/place-queries";
import { cap, LinkList } from "../link-list";
import { Panel } from "../overview/panels";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { ArchiveBusinessDialog, BusinessActionsMenu } from "./businesses-page";
import { LocationFormSheet } from "./location-form";
import { PlaceCustomersPanel } from "./place-customers";
import { BusinessMark, Measured, NetworkStatusBadge } from "./shared";

const DAYS: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{children}</p>
    </div>
  );
}

function ContactPanel({ b }: { b: BusinessSummary }) {
  const c = b.contact;
  const rows = [
    {
      icon: Phone,
      value: c?.phone,
      href: c?.phone ? `tel:${c.phone.replace(/\s/g, "")}` : undefined,
    },
    { icon: Mail, value: c?.email, href: c?.email ? `mailto:${c.email}` : undefined },
    { icon: Globe, value: c?.website, href: c?.website ?? undefined },
  ].filter((r) => r.value);
  return (
    <Panel title="Contact">
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No contact details yet.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {rows.map(({ icon: Icon, value, href }) => (
            <li key={value} className="flex items-center gap-2">
              <Icon className="size-4 text-muted-foreground" />
              <a
                href={href}
                className="truncate hover:underline"
                {...(href?.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}
              >
                {value}
              </a>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function HoursPanel({ b }: { b: BusinessSummary }) {
  return (
    <Panel title="Opening hours">
      {!b.openingHours ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Clock className="mt-0.5 size-4 shrink-0" />
          Not set. Opening hours can be edited once the business profile API ships (M3).
        </p>
      ) : (
        <dl className="space-y-1 text-sm">
          {b.openingHours.map((h) => (
            <div key={h.day} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{DAYS[h.day]}</dt>
              <dd className="tabular">
                {h.opens && h.closes ? `${h.opens} – ${h.closes}` : "Closed"}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

export function BusinessProfile() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { demo } = useWorkspace();
  // Demo data is pinned to its own "today"; live data uses the clock at page load.
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const { data: b, error, isPending, refetch } = useBusiness(id);
  const locations = useLocations({ q: "", businessId: id, status: "all" });
  const activity = useBusinessActivity(id);
  const action = useBusinessAction();
  const [archiving, setArchiving] = useState(false);
  const [addingLocation, setAddingLocation] = useState(false);

  const back = (
    <Link
      href="/dashboard/businesses"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Businesses
    </Link>
  );

  if (isPending) {
    return (
      <div className="space-y-5">
        {back}
        <div className="flex items-center gap-3">
          <Skeleton className="size-12 rounded-lg" />
          <div className="space-y-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-3 w-32" />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !b) {
    const notFound = demo && error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<Building2 />} title="Business not found" className="py-16">
            It may have been archived, or it belongs to another organisation.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/businesses/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }

  // Campaign participation, rolled up from this business's locations.
  const participation = new Map<string, { name: string; visits: number }>();
  for (const l of locations.data ?? []) {
    for (const c of l.campaigns) {
      const cur = participation.get(c.id) ?? { name: c.name, visits: 0 };
      cur.visits += c.verifiedVisits;
      participation.set(c.id, cur);
    }
  }

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <BusinessMark name={b.name} className="size-12 rounded-lg text-sm" />
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
              {b.name} <NetworkStatusBadge status={b.status} /> {demo && <DemoBadge />}
            </h1>
            <p className="text-sm text-muted-foreground">
              {b.category ?? "No category"} · <span className="font-mono text-xs">{b.slug}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAddingLocation(true)}
            disabled={b.status === "archived"}
          >
            <Plus /> Add location
          </Button>
          <BusinessActionsMenu
            business={b}
            showView={false}
            onRun={(a) => action.mutate({ id: b.id, action: a })}
            onArchive={() => setArchiving(true)}
          />
        </div>
      </div>

      {b.status === "pending" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          This merchant is waiting for approval. It can’t join campaigns until an organisation admin
          approves it.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Locations">{formatNumber(b.stats.locations)}</Stat>
        <Stat label="Active campaigns">{formatNumber(b.stats.activeCampaigns)}</Stat>
        <Stat label="Verified visits · last 30 days">
          <Measured value={b.stats.verifiedVisits30d} />
        </Stat>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Panel title="About">
            <p className="text-sm text-muted-foreground">
              {b.description || "No description yet."}
            </p>
          </Panel>
          <Panel
            title="Locations"
            action={
              <Link
                href={`/dashboard/locations?business=${b.id}`}
                className="text-xs font-medium text-primary hover:underline"
              >
                Manage locations
              </Link>
            }
          >
            {locations.isPending ? (
              <Skeleton className="h-16 w-full" />
            ) : locations.error ? (
              <QueryErrorState
                error={locations.error}
                endpoint="GET /api/v1/locations"
                className="py-6"
              />
            ) : locations.data.length === 0 ? (
              <EmptyState
                title="No locations yet"
                actions={
                  <Button size="sm" variant="outline" onClick={() => setAddingLocation(true)}>
                    <Plus /> Add location
                  </Button>
                }
              >
                Customers verify visits at a location, so add at least one.
              </EmptyState>
            ) : (
              <ul className="-my-2 divide-y">
                {locations.data.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 py-2.5">
                    <MapPin className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/dashboard/locations/${l.id}`}
                        className="block truncate text-sm font-medium hover:underline"
                      >
                        {l.name}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">
                        {l.address ?? "No address"}
                      </p>
                    </div>
                    <span className="hidden text-xs text-muted-foreground sm:block">
                      <Measured value={l.stats.verifiedVisits30d} /> visits
                    </span>
                    <NetworkStatusBadge status={l.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Campaign participation">
            {participation.size === 0 ? (
              <p className="text-sm text-muted-foreground">Not taking part in any campaign yet.</p>
            ) : (
              <ul className="-my-2 divide-y">
                {[...participation].map(([cid, c]) => (
                  <li key={cid} className="flex items-center gap-3 py-2.5 text-sm">
                    <Megaphone className="size-4 text-muted-foreground" />
                    <Link
                      href={`/dashboard/campaigns/${cid}`}
                      className="flex-1 truncate font-medium hover:underline"
                    >
                      {c.name}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      <span className="font-medium text-foreground tabular">
                        {formatNumber(c.visits)}
                      </span>{" "}
                      verified visits
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {activity.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : activity.error ? (
            <QueryErrorState
              error={activity.error}
              endpoint="GET /api/v1/businesses/:id/activity"
              onRetry={() => activity.refetch()}
              className="py-6"
            />
          ) : (
            <div className="grid items-start gap-3 md:grid-cols-2">
              <LinkList
                title="Rewards to pick up here"
                icon={<Gift />}
                items={activity.data.rewards.map((r) => ({
                  key: r.id,
                  href: `/dashboard/rewards/${r.id}`,
                  name: r.name,
                  meta: `${cap(r.status)} · ${r.locations} ${r.locations === 1 ? "location" : "locations"}`,
                }))}
                empty="No pickup reward lists any of these locations."
              />
              <LinkList
                title="Coupons valid here"
                icon={<Ticket />}
                items={activity.data.coupons.map((c) => ({
                  key: c.id,
                  href: `/dashboard/coupons/${c.id}`,
                  name: c.name,
                  meta: `${c.scope === "all" ? "Network-wide" : "This business"} · ${cap(c.status)}`,
                }))}
                empty="No coupon names this business, and none is network-wide."
              />
            </div>
          )}
        </div>
        <div className="space-y-3">
          {activity.data && <PlaceCustomersPanel customers={activity.data.customers} now={now} />}
          <ContactPanel b={b} />
          <HoursPanel b={b} />
          <Panel title="Staff">
            <p className="text-sm text-muted-foreground">
              Business owners and staff are managed under{" "}
              <Link href="/dashboard/team" className="text-primary hover:underline">
                Team
              </Link>{" "}
              once member invites ship (M3).
            </p>
          </Panel>
        </div>
      </div>

      <LocationFormSheet
        open={addingLocation}
        onOpenChange={setAddingLocation}
        location={null}
        businesses={[{ id: b.id, name: b.name }]}
        defaultBusinessId={b.id}
      />
      <ArchiveBusinessDialog
        business={archiving ? b : null}
        pending={action.isPending}
        onCancel={() => setArchiving(false)}
        onConfirm={() =>
          action.mutate(
            { id: b.id, action: "archive" },
            {
              onSuccess: () => router.push("/dashboard/businesses"),
              onSettled: () => setArchiving(false),
            },
          )
        }
      />
    </div>
  );
}
