"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import type {
  CampaignAnalytics,
  CampaignConfig,
  CampaignDetail,
  CampaignLinks,
  CampaignSummary,
} from "./contracts";
import {
  demoCampaignAnalytics,
  demoCampaignById,
  demoCampaignDetail,
  demoCampaignLinks,
  saveDemoConfig,
} from "./demo-campaigns";

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

const notFound = () => new ApiError("not-implemented", "Campaign not found", 404, "NOT_FOUND");

export function useCampaign(id: string | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign", orgKey, id],
    enabled: !!id,
    queryFn: () => {
      if (!demo) return apiFetch<CampaignDetail>(`/campaigns/${id}`);
      const c = demoCampaignDetail(orgId, id!);
      return c ? delay(structuredClone(c)) : Promise.reject(notFound());
    },
  });
}

export function useCampaignAnalytics(c: CampaignSummary | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign", orgKey, c?.id, "analytics", c?.status, c?.updatedAt],
    enabled: !!c,
    queryFn: () =>
      demo
        ? delay(demoCampaignAnalytics(orgId, c!), 400)
        : apiFetch<CampaignAnalytics>(`/campaigns/${c!.id}/analytics`),
  });
}

export function useCampaignLinks(id: string | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign", orgKey, id, "links"],
    enabled: !!id,
    queryFn: () =>
      demo
        ? delay(demoCampaignLinks(orgId, id!), 350)
        : apiFetch<CampaignLinks>(`/campaigns/${id}/links`),
  });
}

/**
 * Saves the edited config as a new version. `baseVersion` lets the API reject the save (409)
 * if someone else saved a newer version in the meantime, instead of silently overwriting it.
 */
export function useSaveCampaignConfig() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; baseVersion: number; config: CampaignConfig }) => {
      if (!demo) {
        return apiFetch<{ campaign: CampaignSummary; changed: string[] }>(
          `/campaigns/${v.id}/config`,
          {
            method: "PUT",
            body: JSON.stringify({ baseVersion: v.baseVersion, config: v.config }),
            headers: { "Idempotency-Key": crypto.randomUUID() },
          },
        );
      }
      const current = demoCampaignById(v.id);
      if (!current) throw notFound();
      if (current.status === "completed" || current.status === "archived")
        throw new Error(`A ${current.status} campaign can’t be changed`);
      if (current.configVersion !== v.baseVersion)
        throw new Error(
          `Version ${current.configVersion} was saved while you were editing. Reload to see it.`,
        );
      return delay(saveDemoConfig(orgId, v.id, v.config), 400);
    },
    onSuccess: ({ campaign, changed }) => {
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      qc.invalidateQueries({ queryKey: ["campaign"] });
      if (changed.length === 0) {
        toast.info("No changes to save");
        return;
      }
      toast.success(`Saved as version ${campaign.configVersion}`, {
        description: demo
          ? "Demo mode — nothing was saved."
          : `Changed: ${changed.join(", ")}. Earlier activity keeps the version it ran under.`,
      });
    },
    onError: (e) => toast.error("Couldn’t save the campaign", { description: e.message }),
  });
}
