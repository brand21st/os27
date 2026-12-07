"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiFetch } from "./api";
import type {
  CampaignConfig,
  CampaignStatus,
  CampaignSummary,
  DateRange,
  OverviewResponse,
  Page,
  Recommendation,
} from "./contracts";
import { DEMO_CAMPAIGNS, demoCampaignPage, demoOverview, demoRecommendations } from "./demo";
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

/** Demo campaigns live in a module-level store so demo actions persist for the session. */
let demoCampaignStore: CampaignSummary[] = [...DEMO_CAMPAIGNS];

export function useCampaigns(params: CampaignListParams) {
  const { demo } = useWorkspace();
  return useQuery({
    queryKey: qk.campaigns(demo ? "demo" : "live", params),
    queryFn: () =>
      demo
        ? demoDelay(demoCampaignPage(demoCampaignStore, params))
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
  const { demo } = useWorkspace();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: CampaignAction }) => {
      if (!demo) {
        return apiFetch<CampaignSummary>(`/campaigns/${id}/${action}`, { method: "POST" });
      }
      const current = demoCampaignStore.find((c) => c.id === id);
      if (!current) throw new Error("Campaign not found");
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
          updatedAt: new Date().toISOString().slice(0, 10),
        };
        demoCampaignStore = [copy, ...demoCampaignStore];
        return copy;
      }
      const next: Record<Exclude<CampaignAction, "duplicate">, CampaignStatus> = {
        publish: "active",
        pause: "paused",
        resume: "active",
        archive: "archived",
      };
      const updated = { ...current, status: next[action] };
      demoCampaignStore = demoCampaignStore.map((c) => (c.id === id ? updated : c));
      return demoDelay(updated, 200);
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast.success(ACTION_COPY[v.action], {
        description: demo ? "Demo mode — nothing was saved." : undefined,
      });
    },
    onError: (e) => toast.error("Action failed", { description: e.message }),
  });
}

export function useCreateCampaign() {
  const { demo } = useWorkspace();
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
        status: publish ? "scheduled" : "draft",
        participants: 0,
        engagements: 0,
        verifiedConversions: 0,
        budget: null,
        startsAt: config.rules.startsAt,
        endsAt: config.rules.endsAt,
        configVersion: 1,
        updatedAt: new Date().toISOString().slice(0, 10),
      };
      demoCampaignStore = [created, ...demoCampaignStore];
      return demoDelay(created, 400);
    },
    onSuccess: (c, v) => {
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      toast.success(v.publish ? `“${c.name}” scheduled` : `“${c.name}” saved as draft`, {
        description: demo ? "Demo mode — nothing was saved." : undefined,
      });
    },
    onError: (e) => toast.error("Couldn't create the campaign", { description: e.message }),
  });
}
