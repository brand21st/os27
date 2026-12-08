"use client";

import { useQuery } from "@tanstack/react-query";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  AnalyticsData,
  AnalyticsFilterOptions,
  AnalyticsFilters,
  AnalyticsSection,
} from "./contracts";
import { demoAnalytics, demoAnalyticsOptions } from "./demo-analytics";

/*
 * Proposed API (M6), read-only:
 *   GET /analytics/:section?range&campaignId&businessId&locationId&segment&channel
 *   GET /analytics/filters   (campaigns and locations the caller may see)
 * The API scopes every query to the caller's organisation and permissions (analytics.read),
 * aggregates server-side, and withholds counts under the privacy threshold.
 */

const delay = <T>(v: T, ms = 350) => new Promise<T>((r) => setTimeout(() => r(v), ms));

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgId: org?.id ?? "", orgKey: demo ? (org?.id ?? "demo") : "live" };
}

export function useAnalytics<S extends AnalyticsSection>(section: S, filters: AnalyticsFilters) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["analytics", orgKey, section, filters],
    queryFn: () =>
      demo
        ? delay(demoAnalytics(orgId, section, filters))
        : apiFetch<AnalyticsData[S]>(`/analytics/${section}`, {
            query: {
              range: filters.range,
              campaignId: filters.campaignId === "all" ? undefined : filters.campaignId,
              businessId: filters.businessId === "all" ? undefined : filters.businessId,
              locationId: filters.locationId === "all" ? undefined : filters.locationId,
              segment: filters.segment === "all" ? undefined : filters.segment,
              channel: filters.channel === "all" ? undefined : filters.channel,
            },
          }),
    // Keep showing the old figures while filters change, but never another section's data.
    placeholderData: ((prev: unknown, prevQuery?: { queryKey: readonly unknown[] }) =>
      prevQuery?.queryKey[2] === section ? prev : undefined) as never,
  });
}

export function useAnalyticsOptions() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["analytics-options", orgKey],
    queryFn: () =>
      demo
        ? delay(demoAnalyticsOptions(orgId), 150)
        : apiFetch<AnalyticsFilterOptions>("/analytics/filters"),
  });
}
