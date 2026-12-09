"use client";

import Link from "next/link";
import { useState } from "react";
import { ExternalLink, MapPinOff } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { FestivalPin } from "@/lib/dashboard/contracts";
import { useFestivalMap } from "@/lib/dashboard/festival-queries";
import { formatNumber } from "@/lib/dashboard/format";
import { Panel } from "../overview/panels";
import { EmptyState, QueryErrorState } from "../states";
import { FestivalGate, FestivalHeader, useScope } from "./shared";
import { StreetMap } from "./street-map";

const osm = (p: FestivalPin) =>
  `https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=18/${p.latitude}/${p.longitude}`;

function PinDetail({ p }: { p: FestivalPin }) {
  return (
    <div className="space-y-3 text-sm">
      <div>
        <Link href={`/dashboard/locations/${p.locationId}`} className="font-medium hover:underline">
          {p.name}
        </Link>
        <p className="text-xs text-muted-foreground">
          <Link href={`/dashboard/businesses/${p.businessId}`} className="hover:underline">
            {p.businessName}
          </Link>
          {p.address ? ` · ${p.address}` : ""}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-2">
        <div className="rounded-md border p-2">
          <dt className="text-xs text-muted-foreground">Verified visits, 30 d</dt>
          <dd className="font-semibold tabular-nums">
            {p.verifiedVisits30d === null ? "—" : formatNumber(p.verifiedVisits30d)}
          </dd>
        </div>
        <div className="rounded-md border p-2">
          <dt className="text-xs text-muted-foreground">QR scans, 30 d</dt>
          <dd className="font-semibold tabular-nums">
            {p.qrScans30d === null ? "—" : formatNumber(p.qrScans30d)}
          </dd>
        </div>
      </dl>
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">Checkpoints here</p>
        {p.checkpoints.length === 0 ? (
          <p className="text-xs text-muted-foreground">No hunt uses this venue yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {p.checkpoints.map((c) => (
              <li key={c.id} className="rounded-md border p-2">
                <span className="block">{c.name}</span>
                <span className="block text-xs text-muted-foreground">
                  <Link href={`/dashboard/treasure-hunts/${c.hunt.id}`} className="hover:underline">
                    {c.hunt.name}
                  </Link>
                  {c.hunt.status !== "active" ? ` (${c.hunt.status})` : ""} · {c.points} pts
                  {c.reached !== null ? ` · reached ${formatNumber(c.reached)} times` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <a
        href={osm(p)}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
      >
        Open in OpenStreetMap <ExternalLink className="size-3" />
      </a>
    </div>
  );
}

function TownMap() {
  const { scope } = useScope();
  const { data, error, isPending, refetch } = useFestivalMap();
  const [picked, setPicked] = useState<string | null>(null);

  const pins = data?.pins ?? [];
  const inScope = pins.filter((p) => scope === "all" || p.businessId === scope);
  const selected =
    pins.find((p) => p.locationId === picked) ??
    inScope.find((p) => p.checkpoints.length) ??
    inScope[0];

  return (
    <div className="space-y-5">
      <FestivalHeader
        title="Town map"
        description="Every venue and the hunt checkpoints at it. Numbers on pins are active checkpoints."
      />
      {isPending ? (
        <Skeleton className="h-96" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /festivals/:id/map"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : pins.length === 0 ? (
        <EmptyState className="py-16" title="No venues on the map yet">
          Add coordinates to locations and they’ll appear here.
        </EmptyState>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-3">
          <div className="space-y-2 lg:col-span-2">
            <StreetMap
              pins={pins}
              selected={selected?.locationId ?? null}
              onSelect={setPicked}
              scope={scope}
            />
            <p className="text-xs text-muted-foreground">
              Map data © OpenStreetMap contributors. Use Ctrl + scroll to zoom.
              {scope !== "all" && " Other merchants’ venues are faded."}
            </p>
          </div>
          <div className="space-y-3">
            <Panel title="Venue">{selected ? <PinDetail p={selected} /> : null}</Panel>
            {data.unplaced.length > 0 && (
              <Panel title="Not on the map">
                <ul className="space-y-1.5 text-sm">
                  {data.unplaced.map((u) => (
                    <li key={u.locationId} className="flex items-start gap-2">
                      <MapPinOff className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      <span>
                        <Link
                          href={`/dashboard/locations/${u.locationId}`}
                          className="hover:underline"
                        >
                          {u.name}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {u.businessName} · no coordinates
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function FestivalMapPage() {
  return (
    <FestivalGate>
      <TownMap />
    </FestivalGate>
  );
}
