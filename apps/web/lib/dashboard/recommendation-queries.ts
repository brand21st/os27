"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";

/** Matches `RecommendationView` in apps/api/src/flows/flow-recommendations.service.ts. */
export interface Recommendation {
  id: string;
  batchId: string;
  kind:
    "drop_off" | "step" | "message" | "reward" | "segment" | "ab_test" | "location" | "retention";
  title: string;
  /** The metrics the AI cited, with their real values (filled in by the server). */
  evidence: { key: string; label: string; value: number | string }[];
  action: string;
  /** An estimate, never a promise. */
  expectedBenefit: string;
  confidence: "low" | "medium" | "high";
  /** For the flow-design assistant; null when the change is outside the flow. */
  changeInstruction: string | null;
  status: "open" | "applied" | "dismissed" | "superseded";
  model: string | null;
  flowVersion: number | null;
  periodStart: string | null;
  periodEnd: string;
  createdAt: string;
  decidedAt: string | null;
}

export interface RecommendationList {
  available: boolean;
  canGenerate: boolean;
  recommendations: Recommendation[];
}

function useMode() {
  const { demo, org, permissions } = useWorkspace();
  return {
    demo,
    orgKey: demo ? (org?.id ?? "demo") : "live",
    canRead: !demo && (permissions.has("campaigns.manage") || permissions.has("analytics.read")),
  };
}

/** Recommendations need real results and a configured AI, so there are none in demo mode. */
export function useRecommendations(campaignId: string | undefined) {
  const { orgKey, canRead } = useMode();
  return useQuery({
    queryKey: ["flow-recommendations", orgKey, campaignId],
    enabled: !!campaignId && canRead,
    queryFn: () => apiFetch<RecommendationList>(`/campaigns/${campaignId}/flow/recommendations`),
  });
}

export function useGenerateRecommendations(campaignId: string) {
  const { orgKey } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<RecommendationList>(`/campaigns/${campaignId}/flow/recommendations`, {
        method: "POST",
      }),
    onSuccess: (list) => qc.setQueryData(["flow-recommendations", orgKey, campaignId], list),
  });
}

export function useDecideRecommendation(campaignId: string) {
  const { orgKey } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; decision: "applied" | "dismissed" }) =>
      apiFetch<Recommendation>(`/campaigns/${campaignId}/flow/recommendations/${v.id}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision: v.decision }),
      }),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: ["flow-recommendations", orgKey, campaignId] }),
  });
}
