"use client";

import Link from "next/link";
import {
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
import {
  ANALYTICS_CHANNELS,
  type AcquisitionAnalytics,
  type CampaignsAnalytics,
  type EngagementAnalytics,
  type LocationsAnalytics,
  type QrSectionAnalytics,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { CampaignStatusBadge } from "../campaign-status";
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
const CHANNEL_LABEL = Object.fromEntries(ANALYTICS_CHANNELS.map((c) => [c.value, c.label]));

/* ---------- Engagement ---------- */

const ACTIVITY = [
  { key: "scans", label: "QR scans", color: COLORS[0] },
  { key: "visits", label: "Verified visits", color: COLORS[1] },
  { key: "joins", label: "Campaign joins", color: COLORS[2] },
  { key: "claims", label: "Reward claims", color: COLORS[3] },
] as const;

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Heatmap({ cells }: { cells: EngagementAnalytics["heatmap"] }) {
  const max = Math.max(1, ...cells.map((c) => c.count));
  const hours = [...new Set(cells.map((c) => c.hour))];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] table-fixed border-separate border-spacing-0.5 text-[11px]">
        <caption className="sr-only">Verified actions by weekday and hour</caption>
        <thead>
          <tr>
            <th className="w-10" />
            {hours.map((h) => (
              <th key={h} scope="col" className="font-normal text-muted-foreground">
                {h % 2 === 0 ? `${h}:00` : ""}
                <span className="sr-only">{h % 2 === 0 ? "" : `${h}:00`}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DAY_NAMES.map((d, day) => (
            <tr key={d}>
              <th scope="row" className="pr-1 text-left font-normal text-muted-foreground">
                {d}
              </th>
              {hours.map((h) => {
                const c = cells.find((x) => x.day === day && x.hour === h)?.count ?? 0;
                return (
                  <td
                    key={h}
                    title={`${d} ${h}:00 – ${formatNumber(c)} verified actions`}
                    className="h-6 rounded-sm"
                    style={{
                      background: `color-mix(in oklab, var(--chart-1) ${Math.round((c / max) * 90) + 6}%, transparent)`,
                    }}
                  >
                    <span className="sr-only">{c}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">
        Darker is busier. Times are in the organisation’s time zone.
      </p>
    </div>
  );
}

export function EngagementSection({ data }: { data: EngagementAnalytics }) {
  return (
    <div className="space-y-4">
      <StatGrid stats={data.stats} />
      <Panel title="Daily activity" action={<AvailabilityTag kind="measured" />}>
        <div className="space-y-3">
          <Legend items={ACTIVITY.map((a) => ({ label: a.label, color: a.color }))} />
          <ChartBox label="QR scans, verified visits, campaign joins and reward claims per day">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.daily} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  tickFormatter={shortDate}
                  tickLine={false}
                  axisLine={false}
                  tick={tick}
                  minTickGap={24}
                />
                <YAxis tickLine={false} axisLine={false} width={44} tick={tick} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelFormatter={(d) => shortDate(String(d))}
                  formatter={fmt}
                />
                {ACTIVITY.map((a) => (
                  <Line
                    key={a.key}
                    type="monotone"
                    dataKey={a.key}
                    name={a.label}
                    stroke={a.color}
                    strokeWidth={2}
                    dot={false}
                    animationDuration={400}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </ChartBox>
        </div>
      </Panel>
      <Panel title="When people engage" action={<AvailabilityTag kind="measured" />}>
        <Heatmap cells={data.heatmap} />
      </Panel>
    </div>
  );
}

/* ---------- Acquisition ---------- */

export function AcquisitionSection({ data }: { data: AcquisitionAnalytics }) {
  const total = data.byChannel.reduce((a, c) => a + c.customers, 0);
  const maxCampaign = Math.max(1, ...data.byCampaign.map((c) => c.customers));
  return (
    <div className="space-y-4">
      <StatGrid stats={data.stats} />
      <div className="grid gap-4 lg:grid-cols-5">
        <Panel
          title="New customers per day"
          className="lg:col-span-3"
          action={<AvailabilityTag kind="measured" />}
        >
          <ChartBox label="New customers per day">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.daily} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  tickFormatter={shortDate}
                  tickLine={false}
                  axisLine={false}
                  tick={tick}
                  minTickGap={24}
                />
                <YAxis tickLine={false} axisLine={false} width={40} tick={tick} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  cursor={{ fill: "var(--muted)" }}
                  labelFormatter={(d) => shortDate(String(d))}
                  formatter={(v) => [fmt(v), "New customers"]}
                />
                <Bar dataKey="newCustomers" fill={COLORS[0]} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartBox>
        </Panel>
        <Panel title="How they found you" className="lg:col-span-2">
          {total === 0 ? (
            <EmptyState title="No new customers" className="h-64" />
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center lg:flex-col lg:items-stretch">
              <ChartBox label="New customers by channel" className="h-44 sm:w-44 lg:w-auto">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.byChannel}
                      dataKey="customers"
                      nameKey="channel"
                      innerRadius="58%"
                      outerRadius="90%"
                      paddingAngle={2}
                      animationDuration={400}
                    >
                      {data.byChannel.map((c, i) => (
                        <Cell
                          key={c.channel}
                          fill={COLORS[i % COLORS.length]}
                          stroke="var(--card)"
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(v, n) => [fmt(v), CHANNEL_LABEL[String(n)]]}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </ChartBox>
              <ul className="flex-1 space-y-1.5 text-sm">
                {data.byChannel.map((c, i) => (
                  <li key={c.channel} className="flex items-center gap-2">
                    <span
                      className="size-2.5 shrink-0 rounded-sm"
                      style={{ background: COLORS[i % COLORS.length] }}
                    />
                    <span className="flex-1">{CHANNEL_LABEL[c.channel]}</span>
                    {c.availability !== "measured" && <AvailabilityTag kind={c.availability} />}
                    <span className="w-14 text-right tabular-nums">
                      {formatNumber(c.customers)}
                    </span>
                    <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">
                      {Math.round((c.customers / total) * 100)}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>
      <Panel title="New customers by campaign" action={<AvailabilityTag kind="measured" />}>
        {data.byCampaign.length === 0 ? (
          <EmptyState title="No campaigns ran in this period" />
        ) : (
          <ul className="space-y-2.5">
            {data.byCampaign.map((c) => (
              <li
                key={c.id}
                className="grid grid-cols-[minmax(8rem,14rem)_1fr_4rem] items-center gap-3 text-sm"
              >
                <Link href={`/dashboard/campaigns/${c.id}`} className="truncate hover:underline">
                  {c.name}
                </Link>
                <span className="h-2 rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-[var(--chart-1)]"
                    style={{ width: `${(c.customers / maxCampaign) * 100}%` }}
                  />
                </span>
                <span className="text-right tabular-nums">{formatNumber(c.customers)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

/* ---------- Campaigns ---------- */

export function CampaignsSection({ data }: { data: CampaignsAnalytics }) {
  if (data.rows.length === 0)
    return (
      <EmptyState
        className="py-16"
        title="No campaigns ran in this period"
        actions={
          <Link
            href="/dashboard/campaigns"
            className="text-sm font-medium text-primary hover:underline"
          >
            View campaigns
          </Link>
        }
      >
        Pick a longer date range, or start a campaign.
      </EmptyState>
    );
  const chart = data.rows.map((r) => ({
    name: r.name,
    participants: r.participants,
    verified: r.verified,
  }));
  return (
    <div className="space-y-4">
      <Panel title="Participants and verified actions" action={<AvailabilityTag kind="measured" />}>
        <div className="space-y-3">
          <Legend
            items={[
              { label: "Participants", color: COLORS[0] },
              { label: "Verified actions", color: COLORS[1] },
            ]}
          />
          <ChartBox label="Participants and verified actions per campaign">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="name" tickLine={false} axisLine={false} tick={tick} interval={0} />
                <YAxis tickLine={false} axisLine={false} width={44} tick={tick} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  cursor={{ fill: "var(--muted)" }}
                  formatter={fmt}
                />
                <Bar
                  dataKey="participants"
                  name="Participants"
                  fill={COLORS[0]}
                  radius={[3, 3, 0, 0]}
                />
                <Bar
                  dataKey="verified"
                  name="Verified actions"
                  fill={COLORS[1]}
                  radius={[3, 3, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </ChartBox>
        </div>
      </Panel>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[46rem] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-normal">Campaign</th>
              <th className="px-2 py-2 text-right font-normal">Participants</th>
              <th className="px-2 py-2 text-right font-normal">Engagements</th>
              <th className="px-2 py-2 text-right font-normal">Verified</th>
              <th className="px-2 py-2 text-right font-normal">Conversion</th>
              <th className="px-4 py-2 text-right font-normal">
                Spend per verified <AvailabilityTag kind="estimated" className="ml-1" />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5">
                  <Link
                    href={`/dashboard/campaigns/${r.id}`}
                    className="font-medium hover:underline"
                  >
                    {r.name}
                  </Link>
                  <span className="ml-2">
                    <CampaignStatusBadge status={r.status} />
                  </span>
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  {formatNumber(r.participants)}
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  {formatNumber(r.engagements)}
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">{formatNumber(r.verified)}</td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  {r.conversion === null ? "—" : `${r.conversion}%`}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {r.costPerVerified === null ? (
                    <span className="text-muted-foreground">No budget</span>
                  ) : (
                    `₹${r.costPerVerified.toLocaleString("en-IN")}`
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Figures cover only the days each campaign ran inside the selected period. Spend per verified
        action spreads the budget evenly over the campaign’s dates; actual spend isn’t recorded.
      </p>
    </div>
  );
}

/* ---------- QR codes ---------- */

export function QrSection({ data }: { data: QrSectionAnalytics }) {
  const top = data.rows.slice(0, 8).map((r) => ({ name: r.label, scans: r.scans }));
  return (
    <div className="space-y-4">
      <StatGrid stats={data.stats} />
      {data.rows.length === 0 ? (
        <EmptyState
          className="py-16"
          title="No QR codes match these filters"
          actions={
            <Link href="/dashboard/qr" className="text-sm font-medium text-primary hover:underline">
              View QR codes
            </Link>
          }
        />
      ) : (
        <>
          <Panel title="Most scanned codes" action={<AvailabilityTag kind="measured" />}>
            <ChartBox label="Scans for the most scanned QR codes" className="h-auto">
              <div style={{ height: Math.max(120, top.length * 34) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={top}
                    layout="vertical"
                    margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
                  >
                    <XAxis type="number" hide />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={190}
                      tickLine={false}
                      axisLine={false}
                      tick={tick}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      cursor={{ fill: "var(--muted)" }}
                      formatter={(v) => [fmt(v), "Scans"]}
                    />
                    <Bar dataKey="scans" fill={COLORS[0]} radius={[0, 3, 3, 0]} barSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartBox>
          </Panel>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-normal">Code</th>
                  <th className="px-2 py-2 font-normal">Location</th>
                  <th className="px-2 py-2 text-right font-normal">Scans</th>
                  <th className="px-2 py-2 text-right font-normal">
                    Unique <AvailabilityTag kind="estimated" className="ml-1" />
                  </th>
                  <th className="px-4 py-2 text-right font-normal">Verified visits</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5">
                      <Link href={`/dashboard/qr/${r.id}`} className="font-medium hover:underline">
                        {r.label}
                      </Link>
                    </td>
                    <td className="px-2 py-2.5 text-muted-foreground">{r.location ?? "—"}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{formatNumber(r.scans)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">
                      {formatNumber(r.uniqueVisitors)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {r.verified === null ? (
                        <span className="text-xs text-muted-foreground">Can’t verify visits</span>
                      ) : (
                        formatNumber(r.verified)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- Locations ---------- */

export function LocationsSection({ data }: { data: LocationsAnalytics }) {
  if (data.rows.length === 0)
    return (
      <EmptyState
        className="py-16"
        title="No active locations"
        actions={
          <Link
            href="/dashboard/locations"
            className="text-sm font-medium text-primary hover:underline"
          >
            View locations
          </Link>
        }
      />
    );
  const chart = data.rows.map((r) => ({
    name: r.name,
    verified: r.verified ?? 0,
    scans: r.scans ?? 0,
  }));
  return (
    <div className="space-y-4">
      <Panel
        title="Scans and verified visits by location"
        action={<AvailabilityTag kind="measured" />}
      >
        <div className="space-y-3">
          <Legend
            items={[
              { label: "QR scans", color: COLORS[0] },
              { label: "Verified visits", color: COLORS[1] },
            ]}
          />
          <ChartBox label="QR scans and verified visits for each location">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="name" tickLine={false} axisLine={false} tick={tick} interval={0} />
                <YAxis tickLine={false} axisLine={false} width={44} tick={tick} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  cursor={{ fill: "var(--muted)" }}
                  formatter={fmt}
                />
                <Bar dataKey="scans" name="QR scans" fill={COLORS[0]} radius={[3, 3, 0, 0]} />
                <Bar
                  dataKey="verified"
                  name="Verified visits"
                  fill={COLORS[1]}
                  radius={[3, 3, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </ChartBox>
        </div>
      </Panel>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[44rem] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-normal">Location</th>
              <th className="px-2 py-2 text-right font-normal">QR scans</th>
              <th className="px-2 py-2 text-right font-normal">Verified visits</th>
              <th className="px-2 py-2 text-right font-normal">Rewards redeemed</th>
              <th className="px-4 py-2 text-right font-normal">
                Came back <AvailabilityTag kind="estimated" className="ml-1" />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5">
                  <Link
                    href={`/dashboard/locations/${r.id}`}
                    className="font-medium hover:underline"
                  >
                    {r.name}
                  </Link>
                  {!r.name.startsWith(r.businessName) && (
                    <span className="block text-xs text-muted-foreground">{r.businessName}</span>
                  )}
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  {r.scans === null ? "—" : formatNumber(r.scans)}
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  {r.verified === null ? "—" : formatNumber(r.verified)}
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  {formatNumber(r.redemptions)}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {r.repeatRate === null ? "—" : `${r.repeatRate}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        “Came back” is the share of a location’s visitors seen there again in the period. Guests who
        don’t sign in can’t be recognised, so it’s an estimate.
      </p>
    </div>
  );
}
