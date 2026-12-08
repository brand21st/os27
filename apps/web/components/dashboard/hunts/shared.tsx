"use client";

import { useId } from "react";
import { Globe, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  DigitalVerification,
  HuntStatus,
  PhysicalVerification,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { CampaignStatusBadge } from "../campaign-status";

export function HuntStatusBadge({ status }: { status: HuntStatus }) {
  return <CampaignStatusBadge status={status} />;
}

export const PHYSICAL_VERIFICATION: Record<PhysicalVerification, { label: string; help: string }> =
  {
    rotating_qr: {
      label: "Rotating QR",
      help: "Player scans a code on a staff device that changes every 30 seconds.",
    },
    merchant_confirm: {
      label: "Staff confirm",
      help: "Staff tap to confirm the player is there.",
    },
    purchase_receipt: {
      label: "Purchase receipt",
      help: "Staff confirm a purchase before the checkpoint counts.",
    },
  };

export const DIGITAL_VERIFICATION: Record<DigitalVerification, { label: string; help: string }> = {
  quiz: {
    label: "Quiz question",
    help: "Player answers a question. Answers are checked on the server.",
  },
  secret_code: {
    label: "Secret code",
    help: "Player enters a code you publish somewhere, like a newsletter or a poster.",
  },
};

export function verificationLabel(v: string) {
  return (
    PHYSICAL_VERIFICATION[v as PhysicalVerification]?.label ??
    DIGITAL_VERIFICATION[v as DigitalVerification]?.label ??
    v
  );
}

export function CheckpointKind({ kind }: { kind: "physical" | "digital" }) {
  const Icon = kind === "physical" ? MapPin : Globe;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Icon className="size-3" />
      {kind === "physical" ? "In person" : "Online"}
    </span>
  );
}

export interface MapPoint {
  key: string;
  number: number;
  name: string;
  kind: "physical" | "digital";
  latitude: number | null;
  longitude: number | null;
}

function haversineKm(a: MapPoint, b: MapPoint) {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude! - a.latitude!);
  const dLng = toRad(b.longitude! - a.longitude!);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude!)) * Math.cos(toRad(b.latitude!)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Checkpoints plotted from their location coordinates (north up, to scale, no street map).
 * The line follows the checkpoint order; dashed when players may visit in any order.
 */
export function JourneyMap({
  points,
  order,
  className,
}: {
  points: MapPoint[];
  order: "any" | "sequential";
  className?: string;
}) {
  const placed = points.filter(
    (p) => p.kind === "physical" && p.latitude !== null && p.longitude !== null,
  );
  const online = points.filter((p) => p.kind === "digital");
  const unplaced = points.filter(
    (p) => p.kind === "physical" && (p.latitude === null || p.longitude === null),
  );

  // Several maps can be on one page (editor and preview), so the pattern id must be unique.
  const gridId = `hunt-grid-${useId().replace(/:/g, "")}`;
  const W = 320;
  const H = 200;
  const PAD = 28;
  let coords: { p: MapPoint; x: number; y: number }[] = [];
  if (placed.length) {
    const lats = placed.map((p) => p.latitude!);
    const lngs = placed.map((p) => p.longitude!);
    const k = Math.cos(((Math.min(...lats) + Math.max(...lats)) / 2) * (Math.PI / 180));
    const minX = Math.min(...lngs) * k;
    const maxX = Math.max(...lngs) * k;
    const minY = Math.min(...lats);
    const maxY = Math.max(...lats);
    const spanX = maxX - minX || 1e-6;
    const spanY = maxY - minY || 1e-6;
    const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
    const offX = (W - spanX * scale) / 2;
    const offY = (H - spanY * scale) / 2;
    coords = placed.map((p) => ({
      p,
      x: placed.length === 1 ? W / 2 : offX + (p.longitude! * k - minX) * scale,
      y: placed.length === 1 ? H / 2 : offY + (maxY - p.latitude!) * scale,
    }));
  }
  const routeKm = placed.slice(1).reduce((a, p, i) => a + haversineKm(placed[i], p), 0);

  return (
    <div className={cn("space-y-2", className)}>
      <div className="relative overflow-hidden rounded-lg border bg-muted/30">
        {placed.length === 0 ? (
          <div className="grid aspect-[8/5] place-items-center p-6 text-center text-xs text-muted-foreground">
            Add in-person checkpoints at locations with coordinates to see the route.
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="block aspect-[8/5] w-full"
            role="img"
            aria-label={`Map of ${placed.length} checkpoints${routeKm ? `, route about ${routeKm.toFixed(1)} km` : ""}`}
          >
            <defs>
              <pattern id={gridId} width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M20 0H0V20" fill="none" stroke="var(--border)" strokeWidth="0.5" />
              </pattern>
            </defs>
            <rect width={W} height={H} fill={`url(#${gridId})`} />
            {coords.length > 1 && (
              <polyline
                points={coords.map((c) => `${c.x},${c.y}`).join(" ")}
                fill="none"
                stroke="var(--chart-1)"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeDasharray={order === "any" ? "5 4" : undefined}
                opacity="0.7"
              />
            )}
            {coords.map(({ p, x, y }) => (
              <g key={p.key}>
                <circle
                  cx={x}
                  cy={y}
                  r="10"
                  fill="var(--chart-1)"
                  stroke="var(--card)"
                  strokeWidth="2"
                />
                <text
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize="10"
                  fontWeight="600"
                  fill="#fff"
                >
                  {p.number}
                </text>
                <text
                  x={x + (x > W - 100 ? -14 : 14)}
                  y={y}
                  textAnchor={x > W - 100 ? "end" : "start"}
                  dominantBaseline="central"
                  fontSize="10"
                  fill="var(--foreground)"
                  paintOrder="stroke"
                  stroke="var(--background)"
                  strokeWidth="3"
                >
                  {p.name.length > 22 ? `${p.name.slice(0, 21)}…` : p.name}
                </text>
              </g>
            ))}
          </svg>
        )}
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        {placed.length > 1 && (
          <p>
            Route ≈ <span className="font-medium text-foreground">{routeKm.toFixed(1)} km</span> in
            listed order, straight-line.{" "}
            {order === "any" ? "Players can visit in any order." : "Players follow this order."}
          </p>
        )}
        {online.length > 0 && (
          <p className="flex items-start gap-1">
            <Globe className="mt-0.5 size-3 shrink-0" />
            Online: {online.map((p) => `#${p.number} ${p.name}`).join(", ")}
          </p>
        )}
        {unplaced.length > 0 && (
          <p className="flex items-start gap-1 text-amber-700 dark:text-amber-300">
            <MapPin className="mt-0.5 size-3 shrink-0" />
            No coordinates: {unplaced.map((p) => `#${p.number} ${p.name}`).join(", ")}. Add them on
            the Locations page.
          </p>
        )}
      </div>
    </div>
  );
}

export function maxPoints(checkpoints: { points: unknown }[], bonus: unknown) {
  return checkpoints.reduce((a, c) => a + (Number(c.points) || 0), 0) + (Number(bonus) || 0);
}

export function Stat({ label, value, sub }: { label: string; value: number | null; sub?: string }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular">
        {value === null ? (
          <span className="text-muted-foreground" title="Available with analytics (M6)">
            —
          </span>
        ) : (
          formatNumber(value)
        )}
      </p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}
