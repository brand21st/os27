"use client";

import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ANALYTICS_CHANNELS,
  ANALYTICS_SEGMENTS,
  DATE_RANGES,
  type AnalyticsFilterKey,
  type AnalyticsFilterOptions,
  type AnalyticsFilters,
} from "@/lib/dashboard/contracts";

const NAMES: Record<AnalyticsFilterKey, string> = {
  range: "date range",
  campaign: "campaign",
  business: "business",
  location: "location",
  segment: "segment",
  channel: "channel",
};

function Filter({
  label,
  value,
  items,
  disabled,
  onChange,
  className,
}: {
  label: string;
  value: string;
  items: { value: string; label: string }[];
  disabled: boolean;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <Select
      value={disabled ? (items[0]?.value ?? null) : value}
      onValueChange={(v) => v && onChange(v)}
      items={items}
      disabled={disabled}
    >
      <SelectTrigger
        size="sm"
        className={className ?? "w-44"}
        aria-label={label}
        title={
          disabled ? `The ${label.toLowerCase()} filter doesn’t apply to this section` : undefined
        }
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function FilterBar({
  applies,
  filters,
  options,
  businesses,
  onChange,
}: {
  applies: AnalyticsFilterKey[];
  filters: AnalyticsFilters;
  options: AnalyticsFilterOptions | undefined;
  businesses: { id: string; name: string }[];
  onChange: (f: AnalyticsFilters) => void;
}) {
  const off = (k: AnalyticsFilterKey) => !applies.includes(k);
  const set = (patch: Partial<AnalyticsFilters>) => onChange({ ...filters, ...patch });
  const locations = (options?.locations ?? []).filter(
    (l) => filters.businessId === "all" || l.businessId === filters.businessId,
  );
  const unused = (Object.keys(NAMES) as AnalyticsFilterKey[]).filter(off);
  const changed =
    filters.range !== "30d" ||
    filters.campaignId !== "all" ||
    filters.businessId !== "all" ||
    filters.locationId !== "all" ||
    filters.segment !== "all" ||
    filters.channel !== "all";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Filter
          label="Date range"
          className="w-36"
          value={filters.range}
          items={DATE_RANGES.map((r) => ({ value: r.value, label: r.label }))}
          disabled={off("range")}
          onChange={(v) => set({ range: v as AnalyticsFilters["range"] })}
        />
        <Filter
          label="Campaign"
          value={filters.campaignId}
          items={[
            { value: "all", label: "All campaigns" },
            ...(options?.campaigns ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
          disabled={off("campaign") || !options}
          onChange={(v) => set({ campaignId: v })}
        />
        <Filter
          label="Business"
          value={businesses.length ? filters.businessId : "all"}
          items={
            businesses.length
              ? businesses.map((b) => ({ value: b.id, label: b.name }))
              : [{ value: "all", label: "All businesses" }]
          }
          disabled={off("business") || businesses.length === 0}
          onChange={(v) => {
            // Drop a location that doesn't belong to the newly chosen business.
            const loc = options?.locations.find((l) => l.id === filters.locationId);
            set({
              businessId: v,
              locationId: v !== "all" && loc && loc.businessId !== v ? "all" : filters.locationId,
            });
          }}
        />
        <Filter
          label="Location"
          value={filters.locationId}
          items={[
            { value: "all", label: "All locations" },
            ...locations.map((l) => ({ value: l.id, label: l.name })),
          ]}
          disabled={off("location") || !options}
          onChange={(v) => set({ locationId: v })}
        />
        <Filter
          label="Customer segment"
          value={filters.segment}
          items={ANALYTICS_SEGMENTS.map((s) => ({ value: s.value, label: s.label }))}
          disabled={off("segment")}
          onChange={(v) => set({ segment: v as AnalyticsFilters["segment"] })}
        />
        <Filter
          label="Channel"
          className="w-40"
          value={filters.channel}
          items={ANALYTICS_CHANNELS.map((c) => ({ value: c.value, label: c.label }))}
          disabled={off("channel")}
          onChange={(v) => set({ channel: v as AnalyticsFilters["channel"] })}
        />
        {changed && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              onChange({
                range: "30d",
                campaignId: "all",
                businessId: "all",
                locationId: "all",
                segment: "all",
                channel: "all",
              })
            }
          >
            <RotateCcw /> Reset
          </Button>
        )}
      </div>
      {unused.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {unused.length === 6
            ? "Filters don’t apply here."
            : `The ${unused
                .map((k) => NAMES[k])
                .join(", ")
                .replace(/, ([^,]*)$/, " and $1")} ${
                unused.length === 1 ? "filter doesn’t" : "filters don’t"
              } apply to this section.`}
        </p>
      )}
    </div>
  );
}
