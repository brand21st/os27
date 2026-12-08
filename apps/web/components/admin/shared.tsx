"use client";

import type { ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatNumber } from "@/lib/dashboard/format";
import type { PlatformOrgStatus, SecuritySeverity, ServiceState } from "@/lib/admin/contracts";
import { cn } from "@/lib/utils";
import { DemoBadge } from "@/components/dashboard/states";
import { useWorkspace } from "@/components/dashboard/workspace-context";

export const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
export const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`;

export function AdminHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description: string;
  actions?: ReactNode;
}) {
  const { demo } = useWorkspace();
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          {title} {demo && <DemoBadge />}
        </h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A small segmented control (radio group semantics). */
export function Segmented<T extends string | number>({
  label,
  value,
  onChange,
  items,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: string }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md bg-muted p-0.5 text-xs">
      {items.map((it) => (
        <button
          key={String(it.value)}
          type="button"
          role="radio"
          aria-checked={it.value === value}
          onClick={() => onChange(it.value)}
          className={cn(
            "rounded px-2.5 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            it.value === value
              ? "bg-card font-medium text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function StatTile({
  label,
  value,
  previous,
  note,
  format = (n) => formatNumber(n),
  goodWhenDown,
  tone,
}: {
  label: string;
  value: number;
  previous?: number | null;
  note?: string;
  format?: (n: number) => string;
  goodWhenDown?: boolean;
  tone?: "warn" | "bad";
}) {
  const change =
    previous !== undefined && previous !== null && previous !== 0
      ? (value - previous) / previous
      : null;
  const good = change === null ? null : goodWhenDown ? change < 0 : change > 0;
  return (
    <div
      className={cn(
        "rounded-lg border bg-card p-3",
        tone === "warn" && "border-amber-500/40",
        tone === "bad" && "border-rose-500/40",
      )}
    >
      <p className="text-xs text-muted-foreground" title={note}>
        {label}
      </p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums">{format(value)}</p>
      {change !== null && Math.abs(change) >= 0.001 && (
        <p
          className={cn(
            "text-xs tabular-nums",
            good ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400",
          )}
        >
          {change > 0 ? "+" : ""}
          {(change * 100).toFixed(1)}% vs previous
        </p>
      )}
    </div>
  );
}

const TOOLTIP_STYLE = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--popover-foreground)",
};
const AXIS_TICK = { fontSize: 11, fill: "var(--muted-foreground)" };

export interface Series {
  key: string;
  label: string;
  color: string;
}

export function TrendChart({
  data,
  xKey,
  series,
  kind = "area",
  height = "h-64",
  label,
  yFormat = (v) => formatNumber(v, { compact: true }),
}: {
  data: Record<string, string | number>[];
  xKey: string;
  series: Series[];
  kind?: "area" | "bar";
  height?: string;
  label: string;
  yFormat?: (v: number) => string;
}) {
  const common = (
    <>
      <CartesianGrid vertical={false} stroke="var(--border)" />
      <XAxis dataKey={xKey} tickLine={false} axisLine={false} tick={AXIS_TICK} minTickGap={24} />
      <YAxis
        tickLine={false}
        axisLine={false}
        width={52}
        tick={AXIS_TICK}
        tickFormatter={(v: number) => yFormat(v)}
      />
      <ChartTooltip
        cursor={{ stroke: "var(--border)", fill: "var(--muted)" }}
        contentStyle={TOOLTIP_STYLE}
        formatter={(v, name) => [
          yFormat(Number(v)),
          series.find((s) => s.key === name)?.label ?? name,
        ]}
      />
    </>
  );
  return (
    <div className={height} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        {kind === "bar" ? (
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
            {common}
            {series.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                fill={s.color}
                radius={[3, 3, 0, 0]}
                animationDuration={400}
              />
            ))}
          </BarChart>
        ) : (
          <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
            {common}
            {series.map((s) => (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                stroke={s.color}
                strokeWidth={2}
                fill={s.color}
                fillOpacity={0.08}
                animationDuration={400}
              />
            ))}
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

const ORG_STATUS: Record<PlatformOrgStatus, { label: string; cls: string }> = {
  active: { label: "Active", cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" },
  trial: { label: "Trial", cls: "border-sky-500/40 text-sky-700 dark:text-sky-300" },
  suspended: {
    label: "Suspended",
    cls: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
};

export function OrgStatusBadge({ status }: { status: PlatformOrgStatus }) {
  const s = ORG_STATUS[status];
  return (
    <span className={cn("rounded border px-1.5 py-0.5 text-xs font-medium", s.cls)}>{s.label}</span>
  );
}

const SEVERITY: Record<SecuritySeverity, { label: string; cls: string }> = {
  info: { label: "Info", cls: "border-border text-muted-foreground" },
  warning: { label: "Warning", cls: "border-amber-500/40 text-amber-800 dark:text-amber-300" },
  critical: {
    label: "Critical",
    cls: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
};

export function SeverityBadge({ severity }: { severity: SecuritySeverity }) {
  const s = SEVERITY[severity];
  return (
    <span className={cn("rounded border px-1.5 py-0.5 text-xs font-medium", s.cls)}>{s.label}</span>
  );
}

export const SERVICE_STATE: Record<ServiceState, { label: string; dot: string; text: string }> = {
  operational: {
    label: "Operational",
    dot: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-300",
  },
  degraded: { label: "Degraded", dot: "bg-amber-500", text: "text-amber-800 dark:text-amber-300" },
  down: { label: "Down", dot: "bg-rose-500", text: "text-rose-700 dark:text-rose-300" },
};

export function UsageBar({ used, max, label }: { used: number; max: number; label: string }) {
  const share = Math.min(1, used / max);
  return (
    <div
      className="h-2 overflow-hidden rounded-full bg-muted"
      role="meter"
      aria-label={label}
      aria-valuenow={used}
      aria-valuemin={0}
      aria-valuemax={max}
    >
      <div
        className={cn(
          "h-full",
          share > 0.85 ? "bg-rose-500" : share > 0.65 ? "bg-amber-500" : "bg-primary",
        )}
        style={{ width: `${share * 100}%` }}
      />
    </div>
  );
}

export const shortDate = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
export const shortTime = (d: string) =>
  new Date(d).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }) + " UTC";
