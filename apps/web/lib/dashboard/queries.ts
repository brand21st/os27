"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiFetch } from "./api";
import { formatDate } from "./format";
import type {
  CampaignConfig,
  CampaignStatus,
  CampaignSummary,
  DateRange,
  OverviewResponse,
  Page,
  Recommendation,
} from "./contracts";
import { demoCampaignPage, demoOverview, demoRecommendations } from "./demo";
import {
  demoCampaignById,
  demoCampaignDetail,
  demoCampaignList,
  demoPublishProblems,
  demoToday,
  putDemoCampaign,
  rememberDemoConfig,
} from "./demo-campaigns";
import { useWorkspace } from "@/components/dashboard/workspace-context";

/** Simulated latency so demo mode exercises the same loading states as live data. */
const demoDelay = <T>(value: T, ms = 350) => new Promise<T>((r) => setTimeout(() => r(value), ms));

export const qk = {
  overview: (mode: string, range: DateRange, business: string) =>
    ["overview", mode, range, business] as const,
  recommendations: (mode: string) => ["recommendations", mode] as const,
  campaigns: (mode: string, params: object) => ["campaigns", mode, params] as const,
};

export function useOverview(range: DateRange) {
  const { demo, businessId } = useWorkspace();
  const mode = demo ? "demo" : "live";
  return useQuery({
    queryKey: qk.overview(mode, range, businessId),
    queryFn: () =>
      demo
        ? demoDelay(demoOverview(range, businessId))
        : apiFetch<OverviewResponse>("/dashboard/overview", {
            query: { range, businessId: businessId === "all" ? undefined : businessId },
          }),
    placeholderData: keepPreviousData,
  });
}

export function useRecommendations() {
  const { demo } = useWorkspace();
  return useQuery({
    queryKey: qk.recommendations(demo ? "demo" : "live"),
    queryFn: () =>
      demo
        ? demoDelay(demoRecommendations(), 600)
        : apiFetch<{ items: Recommendation[] }>("/intelligence/recommendations", {
            query: { limit: 3 },
          }).then((r) => r.items),
  });
}

export function useDecideRecommendation() {
  const { demo } = useWorkspace();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; decision: "approved" | "dismissed" }) => {
      if (!demo) {
        await apiFetch(`/intelligence/recommendations/${v.id}/decision`, {
          method: "POST",
          body: JSON.stringify({ decision: v.decision }),
        });
      }
      return v;
    },
    onSuccess: (v) => {
      qc.setQueryData<Recommendation[]>(qk.recommendations(demo ? "demo" : "live"), (old) =>
        old?.map((r) => (r.id === v.id ? { ...r, approval: v.decision } : r)),
      );
      toast.success(
        v.decision === "approved" ? "Recommendation approved" : "Recommendation dismissed",
        {
          description: demo ? "Demo mode — nothing was saved." : undefined,
        },
      );
    },
    onError: (e) => toast.error("Couldn't save your decision", { description: e.message }),
  });
}

export interface CampaignListParams {
  status: CampaignStatus | "all";
  q: string;
  page: number;
  pageSize: number;
}

export function useCampaigns(params: CampaignListParams) {
  const { demo } = useWorkspace();
  return useQuery({
    queryKey: qk.campaigns(demo ? "demo" : "live", params),
    queryFn: () =>
      demo
        ? demoDelay(demoCampaignPage([...demoCampaignList()], params))
        : apiFetch<Page<CampaignSummary>>("/campaigns", {
            query: {
              status: params.status === "all" ? undefined : params.status,
              q: params.q || undefined,
              page: params.page,
              pageSize: params.pageSize,
            },
          }),
    placeholderData: keepPreviousData,
  });
}

export type CampaignAction = "publish" | "pause" | "resume" | "archive" | "duplicate";

const ACTION_COPY: Record<CampaignAction, string> = {
  publish: "Campaign published",
  pause: "Campaign paused",
  resume: "Campaign resumed",
  archive: "Campaign archived",
  duplicate: "Campaign duplicated as a draft",
};

export function useCampaignAction() {
  const { demo, org } = useWorkspace();
  const orgId = org?.id ?? "";
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: CampaignAction }) => {
      if (!demo) {
        return apiFetch<CampaignSummary>(`/campaigns/${id}/${action}`, { method: "POST" });
      }
      const current = demoCampaignById(id);
      if (!current) throw new Error("Campaign not found");
      const today = demoToday();
      if (action === "duplicate") {
        const copy: CampaignSummary = {
          ...current,
          id: `c${Date.now()}`,
          name: `${current.name} (copy)`,
          status: "draft",
          participants: 0,
          engagements: 0,
          verifiedConversions: 0,
          configVersion: 1,
          updatedAt: today,
        };
        const config = demoCampaignDetail(orgId, id)?.config ?? null;
        rememberDemoConfig(orgId, copy.id, config && { ...config, name: copy.name });
        putDemoCampaign(copy);
        return demoDelay(copy, 200);
      }
      if (action === "publish") {
        // Mirrors the API: a campaign can't go live with an incomplete configuration.
        const problems = demoPublishProblems(orgId, id);
        if (problems.length) throw new Error(`Finish the setup first: ${problems.join("; ")}`);
      }
      const status: CampaignStatus =
        action === "pause"
          ? "paused"
          : action === "archive"
            ? "archived"
            : // Publishing a draft that starts later schedules it; "Publish now" on a
              // scheduled campaign starts it today.
              action === "publish" && current.status === "draft" && (current.startsAt ?? "") > today
              ? "scheduled"
              : "active";
      const updated: CampaignSummary = {
        ...current,
        status,
        startsAt: action === "publish" && current.status === "scheduled" ? today : current.startsAt,
        updatedAt: today,
      };
      putDemoCampaign(updated);
      return demoDelay(updated, 200);
    },
    onSuccess: (c, v) => {
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      qc.invalidateQueries({ queryKey: ["campaign"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast.success(
        v.action === "publish" && c.status === "scheduled"
          ? `Scheduled to start ${formatDate(c.startsAt)}`
          : ACTION_COPY[v.action],
        { description: demo ? "Demo mode — nothing was saved." : undefined },
      );
    },
    onError: (e) => toast.error("Action failed", { description: e.message }),
  });
}

export function useCreateCampaign() {
  const { demo, org } = useWorkspace();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ config, publish }: { config: CampaignConfig; publish: boolean }) => {
      if (!demo) {
        return apiFetch<CampaignSummary>("/campaigns", {
          method: "POST",
          body: JSON.stringify({ config, publish }),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const created: CampaignSummary = {
        id: `c${Date.now()}`,
        name: config.name,
        type: config.type,
        status: !publish ? "draft" : config.rules.startsAt > demoToday() ? "scheduled" : "active",
        participants: 0,
        engagements: 0,
        verifiedConversions: 0,
        budget: null,
        startsAt: config.rules.startsAt,
        endsAt: config.rules.endsAt,
        configVersion: 1,
        updatedAt: new Date().toISOString().slice(0, 10),
      };
      rememberDemoConfig(org?.id ?? "", created.id, config);
      putDemoCampaign(created);
      return demoDelay(created, 400);
    },
    onSuccess: (c, v) => {
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      const verb = !v.publish ? "saved as draft" : c.status === "active" ? "is live" : "scheduled";
      toast.success(`“${c.name}” ${verb}`, {
        description: demo ? "Demo mode — nothing was saved." : undefined,
      });
    },
    onError: (e) => toast.error("Couldn't create the campaign", { description: e.message }),
  });
}
