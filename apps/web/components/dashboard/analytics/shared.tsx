"use client";

import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import type { AnalyticsStat, Availability } from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";

export { Panel } from "../overview/panels";

export const AVAILABILITY: Record<Availability, { label: string; help: string; tone: string }> = {
  measured: {
    label: "Measured",
    help: "Counted from recorded events.",
    tone: "text-emerald-700 dark:text-emerald-300",
  },
  estimated: {
    label: "Estimated",
    help: "Modelled or partly inferred, not counted directly.",
    tone: "text-amber-700 dark:text-amber-300 border border-dashed border-current/40 rounded px-1",
  },
  unavailable: {
    label: "Not available",
    help: "Not tracked yet. The note says what it needs.",
    tone: "text-muted-foreground",
  },
};

export function AvailabilityTag({ kind, className }: { kind: Availability; className?: string }) {
  const a = AVAILABILITY[kind];
  return (
    <span
      title={a.help}
      className={cn("text-[11px] font-medium whitespace-nowrap", a.tone, className)}
    >
      {a.label}
    </span>
  );
}

export function formatStat(value: number | null, unit: AnalyticsStat["unit"]) {
  if (value === null) return "—";
  switch (unit) {
    case "percent":
      return `${value.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
    case "minutes":
      return `${formatNumber(value)} min`;
    case "inr":
      return `₹${value.toLocaleString("en-IN")}`;
    default:
      return formatNumber(value);
  }
}

function Change({ stat }: { stat: AnalyticsStat }) {
  if (stat.value === null || stat.previous === undefined) return null;
  if (stat.previous === null || stat.previous === 0)
    return <span className="text-xs text-muted-foreground">No earlier period to compare</span>;
  const d = ((stat.value - stat.previous) / stat.previous) * 100;
  const dir = Math.abs(d) < 0.5 ? "flat" : d > 0 ? "up" : "down";
  const Icon = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : Minus;
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <span
        className={cn(
          "inline-flex items-center font-medium tabular-nums",
          dir === "up" && "text-emerald-600 dark:text-emerald-400",
          dir === "down" && "text-red-600 dark:text-red-400",
        )}
      >
        <Icon className="size-3" />
        {d > 0 ? "+" : ""}
        {d.toFixed(1)}%
      </span>
      vs previous period
    </span>
  );
}

export function StatTile({ stat }: { stat: AnalyticsStat }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-3.5">
      <div className="flex items-start justify-between gap-2">
        <dt className="text-xs text-muted-foreground">{stat.label}</dt>
        <AvailabilityTag kind={stat.availability} />
      </div>
      <dd className="text-xl font-semibold tracking-tight tabular-nums">
        {stat.value === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          formatStat(stat.value, stat.unit)
        )}
      </dd>
      <Change stat={stat} />
      {stat.note && <p className="text-xs text-muted-foreground">{stat.note}</p>}
    </div>
  );
}

export function StatGrid({ stats }: { stats: AnalyticsStat[] }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {stats.map((s) => (
        <StatTile key={s.key} stat={s} />
      ))}
    </dl>
  );
}

export const COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

export const tooltipStyle = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--popover-foreground)",
};
export const tick = { fontSize: 11, fill: "var(--muted-foreground)" };

export const shortDate = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** Chart wrapper: fixed height and an accessible description of what it shows. */
export function ChartBox({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="img" aria-label={label} className={cn("h-64 min-w-0", className)}>
      {children}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span
            className={cn("size-2.5 rounded-sm", i.dashed && "border border-dashed")}
            style={{ background: i.dashed ? "transparent" : i.color, borderColor: i.color }}
          />
          {i.label}
        </li>
      ))}
    </ul>
  );
}
