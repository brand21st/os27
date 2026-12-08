"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  FestivalMap,
  FestivalOverview,
  FraudReviewInput,
  FraudSignal,
  GiftStock,
} from "./contracts";
import {
  demoFestivalMap,
  demoFestivalOverview,
  demoFraudSignals,
  demoGifts,
  reviewDemoFraud,
} from "./demo-festival";

/*
 * Proposed API (M7). The festival is the organisation, so :id is the organisation id.
 *   GET  /festivals/:id/overview?businessId=   metrics, merchants, sponsors, activity
 *   GET  /festivals/:id/map                    located venues with their checkpoints
 *   GET  /festivals/:id/gifts?businessId=      pickup stock and hand-overs by venue
 *   GET  /festivals/:id/fraud-signals
 *   POST /festivals/:id/fraud-signals/:sid/review   { decision, note }
 * The server applies the business filter and checks festival.read / festival.review itself.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const demoCall = <T>(fn: () => T) => new Promise<T>((r) => r(fn())).then((v) => delay(v));

function useMode() {
  const { demo, org } = useWorkspace();
  const orgId = org?.id ?? "";
  return {
    demo,
    orgId,
    orgKey: demo ? orgId || "demo" : `live-${orgId}`,
    base: `/festivals/${encodeURIComponent(orgId)}`,
  };
}

const scopeQuery = (scope: string) =>
  scope === "all" ? "" : `?businessId=${encodeURIComponent(scope)}`;

export function useFestivalOverview(scope: string) {
  const { demo, orgId, orgKey, base } = useMode();
  return useQuery({
    queryKey: ["festival-overview", orgKey, scope],
    enabled: !!orgId,
    queryFn: () =>
      demo
        ? demoCall(() => demoFestivalOverview(orgId, scope))
        : apiFetch<FestivalOverview>(`${base}/overview${scopeQuery(scope)}`),
  });
}

export function useFestivalMap() {
  const { demo, orgId, orgKey, base } = useMode();
  return useQuery({
    queryKey: ["festival-map", orgKey],
    enabled: !!orgId,
    queryFn: () =>
      demo ? demoCall(() => demoFestivalMap(orgId)) : apiFetch<FestivalMap>(`${base}/map`),
  });
}

export function useFestivalGifts(scope: string) {
  const { demo, orgId, orgKey, base } = useMode();
  return useQuery({
    queryKey: ["festival-gifts", orgKey, scope],
    enabled: !!orgId,
    queryFn: () =>
      demo
        ? demoCall(() => demoGifts(orgId, scope))
        : apiFetch<{ items: GiftStock[] }>(`${base}/gifts${scopeQuery(scope)}`).then(
            (r) => r.items,
          ),
  });
}

export function useFraudSignals() {
  const { demo, orgId, orgKey, base } = useMode();
  return useQuery({
    queryKey: ["fraud-signals", orgKey],
    enabled: !!orgId,
    queryFn: () =>
      demo
        ? demoCall(() => demoFraudSignals(orgId))
        : apiFetch<{ items: FraudSignal[] }>(`${base}/fraud-signals`).then((r) => r.items),
  });
}

export function useReviewFraud() {
  const { demo, orgId, base } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: FraudReviewInput }) =>
      demo
        ? demoCall(() => reviewDemoFraud(orgId, id, input))
        : apiFetch<FraudSignal>(`${base}/fraud-signals/${encodeURIComponent(id)}/review`, {
            method: "POST",
            body: JSON.stringify(input),
          }),
    onSuccess: (f) => {
      qc.invalidateQueries({ queryKey: ["fraud-signals"] });
      qc.invalidateQueries({ queryKey: ["festival-overview"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
      toast.success(
        f.status === "confirmed" ? "Marked as fraud" : "Dismissed as not fraud",
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t save the review", { description: e.message }),
  });
}
