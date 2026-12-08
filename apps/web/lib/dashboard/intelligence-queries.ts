"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  AssistantAnswer,
  GrowthPlanGoal,
  PerformanceSummary,
  Recommendation,
} from "./contracts";
import {
  decideDemoRecommendation,
  demoAnswers,
  demoAsk,
  demoGrowthPlan,
  demoPerformanceSummary,
  demoRecommendationsFor,
  sendDemoProposal,
} from "./demo-intelligence";

/*
 * Proposed API (Later):
 *   GET  /intelligence/summary?businessId          GET /intelligence/growth-plan
 *   GET  /intelligence/recommendations             POST /intelligence/recommendations/:id/decision
 *   POST /intelligence/ask { question, businessId } GET /intelligence/answers
 *   POST /intelligence/answers/:id/proposal        (creates a pending recommendation)
 * Answers are computed from aggregates the caller may read (analytics.read). Deciding on a
 * recommendation needs intelligence.approve; publishing a campaign still needs campaigns.publish.
 */

const delay = <T>(v: T, ms = 350) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const demoCall = <T>(fn: () => T, ms?: number) =>
  new Promise<T>((r) => r(fn())).then((v) => delay(v, ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

function useMode() {
  const { demo, org, businessId } = useWorkspace();
  return {
    demo,
    businessId,
    orgId: org?.id ?? "",
    orgKey: demo ? (org?.id ?? "demo") : "live",
  };
}

export function useRecommendations() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["recommendations", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoRecommendationsFor(orgId), 500)
        : apiFetch<{ items: Recommendation[] }>("/intelligence/recommendations").then(
            (r) => r.items,
          ),
  });
}

export function useDecideRecommendation() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; decision: "approved" | "dismissed" }) =>
      demo
        ? demoCall(() => decideDemoRecommendation(orgId, v.id, v.decision))
        : apiFetch<Recommendation>(
            `/intelligence/recommendations/${encodeURIComponent(v.id)}/decision`,
            { method: "POST", body: JSON.stringify({ decision: v.decision }) },
          ),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["recommendations"] });
      qc.invalidateQueries({ queryKey: ["growth-plan"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
      toast.success(
        r.approval === "approved" ? "Recommendation approved" : "Recommendation dismissed",
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn't save your decision", { description: e.message }),
  });
}

export function usePerformanceSummary() {
  const { demo, orgId, orgKey, businessId } = useMode();
  return useQuery({
    queryKey: ["performance-summary", orgKey, businessId],
    queryFn: () =>
      demo
        ? demoCall(() => demoPerformanceSummary(orgId, businessId))
        : apiFetch<PerformanceSummary>("/intelligence/summary", {
            query: { businessId: businessId === "all" ? undefined : businessId },
          }),
  });
}

export function useGrowthPlan() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["growth-plan", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoGrowthPlan(orgId))
        : apiFetch<{ items: GrowthPlanGoal[] }>("/intelligence/growth-plan").then((r) => r.items),
  });
}

export function useAnswers() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["assistant-answers", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoAnswers(orgId), 150)
        : apiFetch<{ items: AssistantAnswer[] }>("/intelligence/answers").then((r) => r.items),
  });
}

export function useAsk() {
  const { demo, orgId, businessId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (question: string) =>
      demo
        ? demoCall(() => demoAsk(orgId, businessId, question), 900)
        : apiFetch<AssistantAnswer>("/intelligence/ask", {
            method: "POST",
            body: JSON.stringify({
              question,
              businessId: businessId === "all" ? undefined : businessId,
            }),
          }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["assistant-answers"] }),
    onError: (e) => toast.error("Couldn't get an answer", { description: e.message }),
  });
}

export function useSendProposal() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (answerId: string) =>
      demo
        ? demoCall(() => sendDemoProposal(orgId, answerId))
        : apiFetch<Recommendation>(
            `/intelligence/answers/${encodeURIComponent(answerId)}/proposal`,
            { method: "POST" },
          ),
    onSuccess: () => {
      for (const k of ["assistant-answers", "recommendations", "growth-plan", "audit-log"])
        qc.invalidateQueries({ queryKey: [k] });
      toast.success("Sent for approval", {
        description: `It’s waiting in Opportunities. Nothing runs until it’s approved.${demo ? " Demo mode — nothing was saved." : ""}`,
      });
    },
    onError: (e) => toast.error("Couldn't send it for approval", { description: e.message }),
  });
}
