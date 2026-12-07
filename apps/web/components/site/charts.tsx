"use client";

import * as React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { weekly } from "@/lib/demo-data";

const nf = new Intl.NumberFormat("en-US");

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number; color?: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg">
      <p className="mb-1 font-medium">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 text-muted-foreground">
          <span className="size-2 rounded-full" style={{ background: p.color }} />
          {p.name}
          <span className="tabular ml-auto pl-3 text-popover-foreground">
            {nf.format(p.value ?? 0)}
          </span>
        </p>
      ))}
    </div>
  );
}

/** Mounted-only wrapper: Recharts measures the DOM, so render after hydration. */
const noopSubscribe = () => () => {};
function useMounted() {
  // false during SSR and hydration, true once running in the browser
  return React.useSyncExternalStore(noopSubscribe, () => true, () => false);
}

export function EngagementTrend({
  height = 220,
  tone = "dark",
}: {
  height?: number;
  tone?: "dark" | "light";
}) {
  const mounted = useMounted();
  const axis = tone === "dark" ? "rgb(255 255 255 / 0.4)" : "rgb(0 0 0 / 0.45)";
  const grid = tone === "dark" ? "rgb(255 255 255 / 0.06)" : "rgb(0 0 0 / 0.06)";
  const second = tone === "dark" ? "#f5f5f3" : "#000000";
  return (
    <div style={{ height }} className="w-full" role="img" aria-label="Line chart of daily engagements and QR scans over the last 7 days (demo data)">
      {mounted && (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={weekly} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id={`eng-${tone}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7B61FF" stopOpacity={0.45} />
                <stop offset="100%" stopColor="#7B61FF" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke={grid} />
            <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} />
            <YAxis tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} tickFormatter={(v) => `${v / 1000}k`} />
            <Tooltip content={<ChartTooltip />} cursor={{ stroke: grid }} />
            <Area type="monotone" dataKey="engagements" name="Engagements" stroke="#7B61FF" strokeWidth={2} fill={`url(#eng-${tone})`} />
            <Area type="monotone" dataKey="scans" name="QR scans" stroke={second} strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="4 4" fill="transparent" />
          </AreaChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

export function ConversionBars({ height = 200 }: { height?: number }) {
  const mounted = useMounted();
  return (
    <div style={{ height }} className="w-full" role="img" aria-label="Bar chart of daily conversions over the last 7 days (demo data)">
      {mounted && (
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={weekly} margin={{ top: 8, right: 0, left: -24, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="rgb(0 0 0 / 0.06)" />
            <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fill: "rgb(0 0 0 / 0.45)", fontSize: 11 }} />
            <YAxis tickLine={false} axisLine={false} tick={{ fill: "rgb(0 0 0 / 0.45)", fontSize: 11 }} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: "rgb(0 0 0 / 0.03)" }} />
            <Bar dataKey="conversions" name="Conversions" fill="#000000" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
