"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  BillingDetailsParsed,
  BillingInterval,
  BillingOverview,
  Plan,
  PlanId,
} from "./contracts";
import {
  DEMO_PLANS,
  changeDemoPlan,
  demoBilling,
  saveDemoBillingDetails,
  setDemoCancel,
} from "./demo-billing";

/*
 * Proposed API (Later): GET /billing, GET /billing/plans, POST /billing/subscription,
 * POST /billing/subscription/cancel, POST /billing/subscription/resume, PATCH /billing/details,
 * POST /billing/portal-session. Card details and invoice PDFs live with the payment provider;
 * the dashboard only ever receives a short-lived link to its hosted page.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

export function useBilling() {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["billing", orgKey],
    queryFn: () => (demo ? delay(demoBilling(orgId)) : apiFetch<BillingOverview>("/billing")),
  });
}

export function usePlans() {
  const { demo } = useMode();
  return useQuery({
    queryKey: ["billing-plans", demo ? "demo" : "live"],
    queryFn: () =>
      demo
        ? delay(structuredClone(DEMO_PLANS), 200)
        : apiFetch<{ items: Plan[] }>("/billing/plans").then((r) => r.items),
    staleTime: 5 * 60_000,
  });
}

function useBillingMutation<V>(
  demoRun: (v: V, orgId: string) => BillingOverview,
  live: (v: V) => { path: string; method: "POST" | "PATCH"; body?: unknown },
  success: (v: V, result: BillingOverview) => string,
  failure: string,
) {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: V) => {
      if (demo) return delay(demoRun(v, orgId));
      const { path, method, body } = live(v);
      return apiFetch<BillingOverview>(path, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    },
    onSuccess: (result, v) => {
      qc.invalidateQueries({ queryKey: ["billing"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
      toast.success(success(v, result), demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error(failure, { description: e.message }),
  });
}

export function useChangePlan() {
  return useBillingMutation(
    (v: { plan: PlanId; interval: BillingInterval }, orgId) =>
      changeDemoPlan(orgId, v.plan, v.interval),
    (v) => ({ path: "/billing/subscription", method: "POST", body: v }),
    (_v, r) =>
      r.scheduledChange ? "Change scheduled for the end of the billing period" : "Plan updated",
    "Couldn’t change the plan",
  );
}

export function useSetCancel() {
  return useBillingMutation(
    (cancel: boolean, orgId) => setDemoCancel(orgId, cancel),
    (cancel) => ({
      path: cancel ? "/billing/subscription/cancel" : "/billing/subscription/resume",
      method: "POST",
    }),
    (cancel) => (cancel ? "Subscription will end at the close of the period" : "Subscription kept"),
    "Couldn’t update the subscription",
  );
}

export function useSaveBillingDetails() {
  return useBillingMutation(
    (v: BillingDetailsParsed, orgId) => saveDemoBillingDetails(orgId, v),
    (v) => ({ path: "/billing/details", method: "PATCH", body: v }),
    () => "Billing details saved",
    "Couldn’t save the billing details",
  );
}
