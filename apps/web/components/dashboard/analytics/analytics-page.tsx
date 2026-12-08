"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ANALYTICS_CHANNELS,
  ANALYTICS_SECTIONS,
  ANALYTICS_SEGMENTS,
  type AnalyticsData,
  type AnalyticsFilterKey,
  type AnalyticsFilters,
  type AnalyticsSection,
  type AnalyticsStat,
} from "@/lib/dashboard/contracts";
import { useAnalytics, useAnalyticsOptions } from "@/lib/dashboard/analytics-queries";
import { downloadFile, toCsv } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { DemoBadge, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { FilterBar } from "./filter-bar";
import {
  AcquisitionSection,
  CampaignsSection,
  EngagementSection,
  LocationsSection,
  QrSection,
} from "./sections-activity";
import {
  FunnelSection,
  JourneySection,
  RetentionSection,
  RewardSection,
  SponsorSection,
} from "./sections-outcomes";
import { AVAILABILITY, AvailabilityTag, formatStat } from "./shared";

const ALL: AnalyticsFilterKey[] = [
  "range",
  "campaign",
  "business",
  "location",
  "segment",
  "channel",
];

/** Which filters each section can honour. The rest are shown disabled, never silently ignored. */
const APPLIES: Record<AnalyticsSection, AnalyticsFilterKey[]> = {
  engagement: ALL,
  acquisition: ["range", "campaign", "business", "location", "channel"],
  campaigns: ["range", "business", "location", "segment", "channel"],
  qr: ["range", "campaign", "business", "location"],
  locations: ["range", "campaign", "business", "segment"],
  retention: ["range", "campaign", "business", "location", "channel"],
  funnels: ALL,
  journeys: ALL,
  rewards: ["range", "business", "location"],
  sponsors: [],
};

const DESCRIPTION: Record<AnalyticsSection, string> = {
  engagement: "How much people are doing, and when.",
  acquisition: "Where new customers come from.",
  campaigns: "How each campaign performed in the period.",
  qr: "Scans and verified visits for each QR code.",
  locations: "Which places draw people in and bring them back.",
  retention: "Whether people keep coming back.",
  funnels: "Where people drop off between a scan and a reward.",
  journeys: "The paths people take after they first find you.",
  rewards: "What gets claimed, used and left to expire.",
  sponsors: "Combined results for each sponsor.",
};

const statRows = (stats: AnalyticsStat[]) => [
  ["Metric", "Value", "Previous period", "Availability", "Note"],
  ...stats.map((s) => [
    s.label,
    formatStat(s.value, s.unit),
    s.previous === undefined || s.previous === null ? "" : formatStat(s.previous, s.unit),
    AVAILABILITY[s.availability].label,
    s.note ?? "",
  ]),
  [],
];

type Row = (string | number | null)[];
const CSV: { [K in AnalyticsSection]: (d: AnalyticsData[K]) => Row[] } = {
  engagement: (d) => [
    ...statRows(d.stats),
    ["Date", "QR scans", "Verified visits", "Campaign joins", "Reward claims"],
    ...d.daily.map((r) => [r.date, r.scans, r.visits, r.joins, r.claims]),
  ],
  acquisition: (d) => [
    ...statRows(d.stats),
    ["Channel", "New customers", "Availability"],
    ...d.byChannel.map((c) => [c.channel, c.customers, c.availability]),
    [],
    ["Campaign", "New customers"],
    ...d.byCampaign.map((c) => [c.name, c.customers]),
    [],
    ["Date", "New customers"],
    ...d.daily.map((r) => [r.date, r.newCustomers]),
  ],
  campaigns: (d) => [
    [
      "Campaign",
      "Status",
      "Participants",
      "Engagements",
      "Verified",
      "Conversion %",
      "Spend per verified (estimated, INR)",
    ],
    ...d.rows.map((r) => [
      r.name,
      r.status,
      r.participants,
      r.engagements,
      r.verified,
      r.conversion,
      r.costPerVerified,
    ]),
  ],
  qr: (d) => [
    ...statRows(d.stats),
    ["Code", "Type", "Location", "Scans", "Unique visitors (estimated)", "Verified visits"],
    ...d.rows.map((r) => [
      r.label,
      r.type,
      r.location,
      r.scans,
      r.uniqueVisitors,
      r.verified ?? "can't verify",
    ]),
  ],
  locations: (d) => [
    [
      "Location",
      "Business",
      "QR scans",
      "Verified visits",
      "Rewards redeemed",
      "Came back % (estimated)",
    ],
    ...d.rows.map((r) => [
      r.name,
      r.businessName,
      r.scans,
      r.verified,
      r.redemptions,
      r.repeatRate,
    ]),
  ],
  retention: (d) => [
    ...statRows(d.stats),
    ["Week of", "People", ...(d.cohorts[0]?.retained.map((_, i) => `Week ${i} %`) ?? [])],
    ...d.cohorts.map((c) => [c.week, c.size, ...c.retained]),
  ],
  funnels: (d) => [
    ["Step", "People", "Availability", "Note"],
    ...d.steps.map((s) => [
      s.stage,
      s.availability === "unavailable" ? "" : s.count,
      s.availability,
      s.note ?? "",
    ]),
  ],
  journeys: (d) => [
    ...statRows(d.stats),
    ["Path", "Customers"],
    ...d.paths.map((p) => [p.steps.join(" > "), p.customers]),
    [],
    ["Time until second visit", "Customers"],
    ...d.timeToReturn.map((b) => [b.bucket, b.customers]),
  ],
  rewards: (d) => [
    ...statRows(d.stats),
    ["Reward", "Funded by", "Claimed", "Redeemed"],
    ...d.top.map((r) => [r.name, r.sponsor ?? "", r.claimed, r.redeemed]),
    [],
    ["Date", "Claimed", "Redeemed"],
    ...d.daily.map((r) => [r.date, r.claimed, r.redeemed]),
  ],
  sponsors: (d) => [
    [`Counts under ${d.privacyThreshold} are withheld`],
    [
      "Sponsor",
      "Status",
      "Brand impressions",
      "Campaign participants",
      "Reward claims",
      "Redeemed",
      "Contributed (INR)",
    ],
    ...d.rows.map((r) => [
      r.name,
      r.status,
      ...[r.impressions, r.participants, r.claims, r.redeemed].map((m) => m.value ?? m.kind),
      r.contributed,
    ]),
  ],
};

function Section({ section, data }: { section: AnalyticsSection; data: unknown }) {
  switch (section) {
    case "engagement":
      return <EngagementSection data={data as AnalyticsData["engagement"]} />;
    case "acquisition":
      return <AcquisitionSection data={data as AnalyticsData["acquisition"]} />;
    case "campaigns":
      return <CampaignsSection data={data as AnalyticsData["campaigns"]} />;
    case "qr":
      return <QrSection data={data as AnalyticsData["qr"]} />;
    case "locations":
      return <LocationsSection data={data as AnalyticsData["locations"]} />;
    case "retention":
      return <RetentionSection data={data as AnalyticsData["retention"]} />;
    case "funnels":
      return <FunnelSection data={data as AnalyticsData["funnels"]} />;
    case "journeys":
      return <JourneySection data={data as AnalyticsData["journeys"]} />;
    case "rewards":
      return <RewardSection data={data as AnalyticsData["rewards"]} />;
    case "sponsors":
      return <SponsorSection data={data as AnalyticsData["sponsors"]} />;
  }
}

const KEY_TEXT = {
  measured: "counted from recorded events",
  estimated: "modelled or partly inferred",
  unavailable: "not tracked yet; the note says what it needs",
} as const;

const isSection = (v: string | null): v is AnalyticsSection =>
  ANALYTICS_SECTIONS.some((s) => s.id === v);

export function AnalyticsPage() {
  const { demo, org, businessId, setBusinessId } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view = params.get("view");
  const section: AnalyticsSection = isSection(view) ? view : "engagement";
  const [filters, setFilters] = useState<Omit<AnalyticsFilters, "businessId">>({
    range: "30d",
    campaignId: "all",
    locationId: "all",
    segment: "all",
    channel: "all",
  });
  const options = useAnalyticsOptions();
  const applies = APPLIES[section];

  // Filters a section can't use are sent as "all" so the figures match what the bar shows.
  const effective: AnalyticsFilters = {
    range: applies.includes("range") ? filters.range : "30d",
    campaignId: applies.includes("campaign") ? filters.campaignId : "all",
    businessId: applies.includes("business") ? businessId : "all",
    locationId: applies.includes("location") ? filters.locationId : "all",
    segment: applies.includes("segment") ? filters.segment : "all",
    channel: applies.includes("channel") ? filters.channel : "all",
  };
  const q = useAnalytics(section, effective);
  const label = ANALYTICS_SECTIONS.find((s) => s.id === section)!.label;

  const go = (s: AnalyticsSection) =>
    router.replace(s === "engagement" ? pathname : `${pathname}?view=${s}`, { scroll: false });

  const exportCsv = () => {
    if (!q.data) return;
    const data = q.data as AnalyticsData[AnalyticsSection];
    const period = "period" in data ? data.period : null;
    const rows: Row[] = [
      [`Engage OS analytics — ${label}`, demo ? "DEMO DATA — illustrative only" : ""],
      [org?.name ?? ""],
      period ? ["Period", `${period.from} to ${period.to}`] : ["Period", "Full sponsorship terms"],
      [
        "Filters",
        [
          effective.campaignId !== "all" &&
            `campaign: ${options.data?.campaigns.find((c) => c.id === effective.campaignId)?.name}`,
          effective.businessId !== "all" &&
            `business: ${org?.businesses.find((b) => b.id === effective.businessId)?.name}`,
          effective.locationId !== "all" &&
            `location: ${options.data?.locations.find((l) => l.id === effective.locationId)?.name}`,
          effective.segment !== "all" &&
            `segment: ${ANALYTICS_SEGMENTS.find((s) => s.value === effective.segment)?.label}`,
          effective.channel !== "all" &&
            `channel: ${ANALYTICS_CHANNELS.find((c) => c.value === effective.channel)?.label}`,
        ]
          .filter(Boolean)
          .join("; ") || "none",
      ],
      [],
      ...(CSV[section] as (d: unknown) => Row[])(data),
    ];
    downloadFile(
      `engage-analytics-${section}-${applies.includes("range") ? effective.range : "all"}${demo ? "-demo" : ""}.csv`,
      toCsv(rows),
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Analytics {demo && <DemoBadge />}</span>}
        description={DESCRIPTION[section]}
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={exportCsv}
            disabled={!q.data || q.isPlaceholderData}
          >
            <Download /> Export CSV
          </Button>
        }
      />

      <nav
        aria-label="Analytics sections"
        className="-mb-px flex gap-1 overflow-x-auto border-b [scrollbar-width:none]"
      >
        {ANALYTICS_SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => go(s.id)}
            aria-current={s.id === section ? "page" : undefined}
            className={cn(
              "border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
              s.id === section
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {s.label}
          </button>
        ))}
      </nav>

      <FilterBar
        applies={applies}
        filters={{ ...filters, businessId }}
        options={options.data}
        businesses={org?.businesses ?? []}
        onChange={(next) => {
          const { businessId: b, ...rest } = next;
          if (b !== businessId) setBusinessId(b);
          setFilters(rest);
        }}
      />

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        Every figure is labelled:
        {(["measured", "estimated", "unavailable"] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <AvailabilityTag kind={k} /> {KEY_TEXT[k]}
          </span>
        ))}
      </p>

      {q.isPending ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : q.error && !q.data ? (
        <QueryErrorState
          error={q.error}
          endpoint={`GET /api/v1/analytics/${section}`}
          onRetry={() => q.refetch()}
          className="py-16"
        />
      ) : (
        <div className={cn("transition-opacity", q.isPlaceholderData && "opacity-60")}>
          <Section section={section} data={q.data} />
        </div>
      )}
    </div>
  );
}
