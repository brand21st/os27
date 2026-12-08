"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  ClaimStatus,
  FunnelAnalytics,
  JourneyAnalytics,
  RetentionAnalytics,
  RewardAnalytics,
  SponsorAnalytics,
  SponsorReportMetric,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { SponsorStatusBadge, ValueKind } from "../sponsors/shared";
import { EmptyState } from "../states";
import {
  AvailabilityTag,
  ChartBox,
  COLORS,
  Legend,
  Panel,
  StatGrid,
  shortDate,
  tick,
  tooltipStyle,
} from "./shared";

const fmt = (v: unknown) => formatNumber(Number(v));

/* ---------- Retention ---------- */

export function RetentionSection({ data }: { data: RetentionAnalytics }) {
  const weeks = data.cohorts[0]?.retained.length ?? 0;
  return (
    <div className="space-y-4">
      <StatGrid stats={data.stats} />
      <Panel title="Weekly cohorts" action={<AvailabilityTag kind="measured" />}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] border-separate border-spacing-0.5 text-xs">
            <caption className="pb-2 text-left text-muted-foreground">
              Each row is the people whose first verified action fell in that week. Columns show the
              share still active each week after.
            </caption>
            <thead>
              <tr className="text-muted-foreground">
                <th scope="col" className="px-2 py-1 text-left font-normal">
                  Week of
                </th>
                <th scope="col" className="px-2 py-1 text-right font-normal">
                  People
                </th>
                {Array.from({ length: weeks }, (_, w) => (
                  <th key={w} scope="col" className="px-1 py-1 font-normal">
                    W{w}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.cohorts.map((c) => (
                <tr key={c.week}>
                  <th scope="row" className="px-2 py-1 text-left font-normal whitespace-nowrap">
                    {shortDate(c.week)}
                  </th>
                  <td className="px-2 py-1 text-right tabular-nums">{formatNumber(c.size)}</td>
                  {c.retained.map((v, w) => (
                    <td
                      key={w}
                      className={cn(
                        "rounded-sm px-1 py-1.5 text-center tabular-nums",
                        v === null && "text-muted-foreground/50",
                        v !== null && v > 55 && "text-primary-foreground",
                      )}
                      style={
                        v === null
                          ? undefined
                          : {
                              background: `color-mix(in oklab, var(--chart-1) ${Math.round(v * 0.9) + 6}%, transparent)`,
                            }
                      }
                    >
                      {v === null ? "·" : `${v}%`}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Returning customers per day" action={<AvailabilityTag kind="measured" />}>
        <ChartBox label="Share of active customers who were returning, per day" className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data.returningDaily}
              margin={{ top: 8, right: 8, bottom: 0, left: -8 }}
            >
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="date"
                tickFormatter={shortDate}
                tickLine={false}
                axisLine={false}
                tick={tick}
                minTickGap={24}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={40}
                tick={tick}
                domain={[0, 60]}
                tickFormatter={(v) => `${v}%`}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(d) => shortDate(String(d))}
                formatter={(v) => [`${v}%`, "Returning"]}
              />
              <Line
                type="monotone"
                dataKey="returningPct"
                stroke={COLORS[0]}
                strokeWidth={2}
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </ChartBox>
      </Panel>
    </div>
  );
}

/* ---------- Funnels ---------- */

export function FunnelSection({ data }: { data: FunnelAnalytics }) {
  const first = data.steps[0]?.count ?? 0;
  if (first === 0)
    return (
      <EmptyState className="py-16" title="No activity for these filters">
        Try a longer date range or fewer filters.
      </EmptyState>
    );
  return (
    <Panel title="From scan to reward">
      <ol className="space-y-3">
        {data.steps.map((s, i) => {
          const prev = i > 0 ? data.steps[i - 1] : null;
          const off = s.availability === "unavailable";
          const ofPrev =
            prev && prev.count > 0 && !off ? Math.round((s.count / prev.count) * 100) : null;
          return (
            <li
              key={s.stage}
              className="grid gap-1 sm:grid-cols-[13rem_1fr_9rem] sm:items-center sm:gap-3"
            >
              <div className="flex items-center gap-2 text-sm">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] tabular-nums">
                  {i + 1}
                </span>
                {s.stage}
              </div>
              <div className="h-7 rounded bg-muted/60">
                {!off && (
                  <div
                    className="h-full rounded bg-[var(--chart-1)]"
                    style={{ width: `${Math.max(2, (s.count / first) * 100)}%` }}
                  />
                )}
              </div>
              <div className="text-xs text-muted-foreground sm:text-right">
                {off ? (
                  <>
                    <AvailabilityTag kind="unavailable" />
                    {s.note && <span className="block">{s.note}</span>}
                  </>
                ) : (
                  <>
                    <span className="font-medium text-foreground tabular-nums">
                      {formatNumber(s.count)}
                    </span>
                    {ofPrev !== null && (
                      <span className="ml-1.5 tabular-nums">{ofPrev}% of previous</span>
                    )}
                    {s.note && <span className="block">{s.note}</span>}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

/* ---------- Journeys ---------- */

export function JourneySection({ data }: { data: JourneyAnalytics }) {
  const max = Math.max(1, ...data.paths.map((p) => p.customers));
  return (
    <div className="space-y-4">
      <StatGrid stats={data.stats} />
      <div className="grid gap-4 lg:grid-cols-5">
        <Panel
          title="Most common first steps"
          className="lg:col-span-3"
          action={<AvailabilityTag kind="measured" />}
        >
          {data.paths.length === 0 ? (
            <EmptyState title="No journeys for these filters" />
          ) : (
            <ul className="space-y-3">
              {data.paths.map((p) => (
                <li key={p.steps.join(">")} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1 text-xs">
                    {p.steps.map((s, i) => (
                      <span key={i} className="flex items-center gap-1">
                        {i > 0 && <ArrowRight className="size-3 text-muted-foreground" />}
                        <span
                          className={cn(
                            "rounded border px-1.5 py-0.5",
                            s === "No further action" && "border-dashed text-muted-foreground",
                          )}
                        >
                          {s}
                        </span>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="h-1.5 flex-1 rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full bg-[var(--chart-1)]"
                        style={{ width: `${(p.customers / max) * 100}%` }}
                      />
                    </span>
                    <span className="w-14 text-right text-xs tabular-nums">
                      {formatNumber(p.customers)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Time until they came back"
          className="lg:col-span-2"
          action={<AvailabilityTag kind="measured" />}
        >
          <ChartBox label="Days between a customer's first and second verified action">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.timeToReturn} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="bucket"
                  tickLine={false}
                  axisLine={false}
                  tick={tick}
                  interval={0}
                />
                <YAxis tickLine={false} axisLine={false} width={40} tick={tick} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  cursor={{ fill: "var(--muted)" }}
                  formatter={(v) => [fmt(v), "Customers"]}
                />
                <Bar dataKey="customers" radius={[3, 3, 0, 0]}>
                  {data.timeToReturn.map((b) => (
                    <Cell
                      key={b.bucket}
                      fill={b.bucket.startsWith("Didn") ? "var(--muted-foreground)" : COLORS[0]}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartBox>
        </Panel>
      </div>
    </div>
  );
}

/* ---------- Rewards ---------- */

const STATUS_LABEL: Record<ClaimStatus, string> = {
  reserved: "Reserved",
  claimed: "Claimed, not used",
  redeemed: "Redeemed",
  expired: "Expired",
  cancelled: "Cancelled",
};
const STATUS_COLOR: Record<ClaimStatus, string> = {
  reserved: COLORS[3],
  claimed: COLORS[0],
  redeemed: COLORS[1],
  expired: "var(--muted-foreground)",
  cancelled: COLORS[4],
};

export function RewardSection({ data }: { data: RewardAnalytics }) {
  const statuses = data.byStatus.filter((s) => s.count > 0);
  return (
    <div className="space-y-4">
      <StatGrid stats={data.stats} />
      <div className="grid gap-4 lg:grid-cols-5">
        <Panel
          title="Claims and redemptions per day"
          className="lg:col-span-3"
          action={<AvailabilityTag kind="measured" />}
        >
          <div className="space-y-3">
            <Legend
              items={[
                { label: "Claimed", color: COLORS[0] },
                { label: "Redeemed", color: COLORS[1] },
              ]}
            />
            <ChartBox label="Reward claims and redemptions per day">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.daily} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={shortDate}
                    tickLine={false}
                    axisLine={false}
                    tick={tick}
                    minTickGap={24}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={36}
                    tick={tick}
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(d) => shortDate(String(d))}
                    formatter={fmt}
                  />
                  <Area
                    type="monotone"
                    dataKey="claimed"
                    name="Claimed"
                    stroke={COLORS[0]}
                    fill={COLORS[0]}
                    fillOpacity={0.15}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="redeemed"
                    name="Redeemed"
                    stroke={COLORS[1]}
                    fill={COLORS[1]}
                    fillOpacity={0.15}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </ChartBox>
          </div>
        </Panel>
        <Panel title="Where claims ended up" className="lg:col-span-2">
          {statuses.length === 0 ? (
            <EmptyState title="No claims in this period" className="h-64" />
          ) : (
            <div className="space-y-3">
              <ChartBox label="Claims in the period by current status" className="h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={statuses}
                      dataKey="count"
                      nameKey="status"
                      innerRadius="58%"
                      outerRadius="90%"
                      paddingAngle={2}
                    >
                      {statuses.map((s) => (
                        <Cell key={s.status} fill={STATUS_COLOR[s.status]} stroke="var(--card)" />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(v, n) => [fmt(v), STATUS_LABEL[n as ClaimStatus]]}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </ChartBox>
              <ul className="space-y-1 text-sm">
                {statuses.map((s) => (
                  <li key={s.status} className="flex items-center gap-2">
                    <span
                      className="size-2.5 rounded-sm"
                      style={{ background: STATUS_COLOR[s.status] }}
                    />
                    <span className="flex-1">{STATUS_LABEL[s.status]}</span>
                    <span className="tabular-nums">{formatNumber(s.count)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>
      {data.top.length > 0 && (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-normal">Reward</th>
                <th className="px-2 py-2 font-normal">Funded by</th>
                <th className="px-2 py-2 text-right font-normal">Claimed</th>
                <th className="px-4 py-2 text-right font-normal">Redeemed so far</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.top.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/dashboard/rewards/${r.id}`}
                      className="font-medium hover:underline"
                    >
                      {r.name}
                    </Link>
                  </td>
                  <td className="px-2 py-2.5 text-muted-foreground">{r.sponsor ?? "You"}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{formatNumber(r.claimed)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {formatNumber(r.redeemed)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ---------- Sponsors ---------- */

function Metric({ m }: { m: SponsorReportMetric }) {
  return (
    <span className="flex flex-col items-end">
      <span className="tabular-nums">{m.value === null ? "—" : formatNumber(m.value)}</span>
      {m.kind !== "measured" && <ValueKind kind={m.kind} />}
    </span>
  );
}

export function SponsorSection({ data }: { data: SponsorAnalytics }) {
  if (data.rows.length === 0)
    return (
      <EmptyState
        className="py-16"
        title="No active or past sponsors"
        actions={
          <Link
            href="/dashboard/sponsors"
            className="text-sm font-medium text-primary hover:underline"
          >
            Go to Sponsors
          </Link>
        }
      >
        Sponsor results appear here once a sponsorship has started.
      </EmptyState>
    );
  const contributions = data.rows.filter((r) => r.contributed > 0);
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[44rem] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-normal">Sponsor</th>
              <th className="px-2 py-2 text-right font-normal">Brand impressions</th>
              <th className="px-2 py-2 text-right font-normal">Campaign participants</th>
              <th className="px-2 py-2 text-right font-normal">Reward claims</th>
              <th className="px-2 py-2 text-right font-normal">Redeemed</th>
              <th className="px-4 py-2 text-right font-normal">Contributed</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.rows.map((r) => (
              <tr key={r.id} className="align-top">
                <td className="px-4 py-2.5">
                  <Link
                    href={`/dashboard/sponsors/${r.id}`}
                    className="font-medium hover:underline"
                  >
                    {r.name}
                  </Link>
                  <span className="ml-2">
                    <SponsorStatusBadge status={r.status} />
                  </span>
                </td>
                <td className="px-2 py-2.5 text-right">
                  <Metric m={r.impressions} />
                </td>
                <td className="px-2 py-2.5 text-right">
                  <Metric m={r.participants} />
                </td>
                <td className="px-2 py-2.5 text-right">
                  <Metric m={r.claims} />
                </td>
                <td className="px-2 py-2.5 text-right">
                  <Metric m={r.redeemed} />
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  ₹{r.contributed.toLocaleString("en-IN")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {contributions.length > 0 && (
        <Panel title="Contributions to campaigns">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <ChartBox label="Share of sponsor contributions by sponsor" className="h-44 sm:w-52">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={contributions}
                    dataKey="contributed"
                    nameKey="name"
                    innerRadius="58%"
                    outerRadius="90%"
                    paddingAngle={2}
                  >
                    {contributions.map((r, i) => (
                      <Cell key={r.id} fill={COLORS[i % COLORS.length]} stroke="var(--card)" />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v) => `₹${Number(v).toLocaleString("en-IN")}`}
                  />
                </PieChart>
              </ResponsiveContainer>
            </ChartBox>
            <ul className="flex-1 space-y-1.5 text-sm">
              {contributions.map((r, i) => (
                <li key={r.id} className="flex items-center gap-2">
                  <span
                    className="size-2.5 rounded-sm"
                    style={{ background: COLORS[i % COLORS.length] }}
                  />
                  <span className="flex-1">{r.name}</span>
                  <span className="tabular-nums">₹{r.contributed.toLocaleString("en-IN")}</span>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}
      <p className="text-xs text-muted-foreground">
        Figures cover each sponsorship’s full term, so the date and other filters don’t apply.
        Counts under {data.privacyThreshold} are hidden so no one can be singled out. Posters,
        banners and big screens can’t be counted.
      </p>
    </div>
  );
}
