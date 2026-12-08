"use client";

import { Globe, Navigation } from "lucide-react";
import type { PlayCampaign, PlayerState } from "@/lib/play/contracts";
import { cn } from "@/lib/utils";
import { Card, PlayGate } from "./shell";

const W = 320;
const H = 240;
const PAD = 28;

function MapView({ g, me }: { g: PlayCampaign; me: PlayerState | null }) {
  const placed = g.checkpoints.filter(
    (c) => c.location?.latitude != null && c.location?.longitude != null,
  );
  const isFound = (id: string) => !!me?.found.some((f) => f.checkpointId === id);
  const lats = placed.map((c) => c.location!.latitude!);
  const lngs = placed.map((c) => c.location!.longitude!);
  const [minLat, maxLat, minLng, maxLng] = [
    Math.min(...lats),
    Math.max(...lats),
    Math.min(...lngs),
    Math.max(...lngs),
  ];
  const x = (lng: number) => PAD + ((lng - minLng) / (maxLng - minLng || 1)) * (W - PAD * 2);
  const y = (lat: number) => H - PAD - ((lat - minLat) / (maxLat - minLat || 1)) * (H - PAD * 2);

  return (
    <div className="space-y-3">
      <Card className="space-y-2 p-2">
        <h1 className="px-2 pt-1 text-base font-semibold">Map</h1>
        {placed.length === 0 ? (
          <p className="px-2 pb-2 text-sm text-muted-foreground">
            This game has no places on a map.
          </p>
        ) : (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full rounded-lg bg-muted/60"
            role="img"
            aria-label={`Sketch map of ${placed.length} checkpoints. Not to scale.`}
          >
            <defs>
              <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
                <path d="M32 0H0V32" fill="none" stroke="currentColor" strokeOpacity="0.07" />
              </pattern>
            </defs>
            <rect width={W} height={H} fill="url(#grid)" />
            {g.order === "sequential" && (
              <polyline
                points={placed
                  .map((c) => `${x(c.location!.longitude!)},${y(c.location!.latitude!)}`)
                  .join(" ")}
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.25"
                strokeDasharray="4 4"
              />
            )}
            {placed.map((c) => {
              const done = isFound(c.id);
              const cx = x(c.location!.longitude!);
              const cy = y(c.location!.latitude!);
              return (
                <g key={c.id}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r="11"
                    className={done ? "fill-emerald-600" : "fill-primary"}
                    stroke="white"
                    strokeWidth="2"
                  />
                  <text
                    x={cx}
                    y={cy + 4}
                    textAnchor="middle"
                    className="fill-white text-[11px] font-semibold"
                  >
                    {done ? "✓" : c.number}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        <p className="px-2 pb-1 text-[11px] text-muted-foreground">
          Sketch only, not to scale. Use Directions to open your maps app.
        </p>
      </Card>
      <Card className="py-1">
        <ul className="divide-y">
          {g.checkpoints.map((c) => {
            const done = isFound(c.id);
            const pinned = placed.includes(c);
            return (
              <li key={c.id} className="flex items-center gap-3 py-3">
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
                    done
                      ? "bg-emerald-600 text-white"
                      : pinned
                        ? "bg-primary text-primary-foreground"
                        : "border text-muted-foreground",
                  )}
                  aria-label={done ? "Found" : undefined}
                >
                  {done ? "✓" : c.number}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{c.name}</p>
                  <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                    {c.location ? (
                      c.location.name
                    ) : (
                      <>
                        <Globe className="size-3" /> Solve it anywhere
                      </>
                    )}
                  </p>
                </div>
                {pinned && !done && (
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${c.location!.latitude},${c.location!.longitude}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-muted"
                  >
                    <Navigation className="size-3" /> Directions
                    <span className="sr-only"> to {c.name} (opens your maps app)</span>
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

export function PlayMapPage() {
  return <PlayGate>{(g, me) => <MapView g={g} me={me} />}</PlayGate>;
}
