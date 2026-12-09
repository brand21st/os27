"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  BillingChangeResult,
  BillingDetailsParsed,
  BillingInterval,
  BillingOverview,
  Plan,
  PlanId,
} from "./contracts";
import {
  DEMO_PLANS,
  cancelDemoSubscription,
  changeDemoPlan,
  demoBilling,
  saveDemoBillingDetails,
} from "./demo-billing";
import { openRazorpayCheckout } from "./razorpay-checkout";

/*
 * API (M6): GET /billing, GET /billing/plans, POST /billing/subscription (then /verify after
 * Razorpay Checkout), POST /billing/subscription/cancel, PATCH /billing/details. Razorpay is
 * reached through InsForge; card details stay inside Razorpay Checkout.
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
        ? delay(structuredClone(DEMO_PLANS) as Plan[], 200)
        : apiFetch<{ items: Plan[] }>("/billing/plans").then((r) => r.items),
    staleTime: 5 * 60_000,
  });
}

const send = <T>(path: string, body?: unknown, method: "POST" | "PATCH" = "POST") =>
  apiFetch<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

type ChangeOutcome = { kind: "done"; billing: BillingOverview } | { kind: "closed" };

/**
 * Subscribe or switch plan. When Razorpay needs the customer to authorise payment, this opens
 * Checkout, then has the API verify the result before anything counts as done.
 */
export function useChangePlan() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { plan: PlanId; interval: BillingInterval }): Promise<ChangeOutcome> => {
      if (demo) {
        const r = await delay(changeDemoPlan(orgId, v.plan, v.interval));
        return { kind: "done", billing: r.billing };
      }
      const r = await send<BillingChangeResult>("/billing/subscription", v);
      if (!r.checkout) return { kind: "done", billing: r.billing };
      const paid = await openRazorpayCheckout(r.checkout);
      if (!paid) return { kind: "closed" };
      return {
        kind: "done",
        billing: await send<BillingOverview>("/billing/subscription/verify", paid),
      };
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["billing"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
    },
    onSuccess: (r) => {
      if (r.kind === "closed") {
        toast.info("Checkout closed", { description: "Nothing was charged or changed." });
        return;
      }
      const b = r.billing;
      toast.success(
        b.scheduledChange
          ? "Switch scheduled for the end of the billing period"
          : b.status === "activating"
            ? "Subscription authorised. It starts once Razorpay takes the first payment."
            : "Billing updated",
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t change the plan", { description: e.message }),
  });
}

function useBillingMutation<V>(
  demoRun: (v: V, orgId: string) => BillingOverview,
  live: (v: V) => Promise<BillingOverview>,
  success: string,
  failure: string,
) {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => (demo ? delay(demoRun(v, orgId)) : live(v)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["billing"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
      toast.success(success, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error(failure, { description: e.message }),
  });
}

export function useCancelSubscription() {
  return useBillingMutation(
    (_: void, orgId) => cancelDemoSubscription(orgId),
    () => send<BillingOverview>("/billing/subscription/cancel"),
    "Subscription will end at the close of the period",
    "Couldn’t cancel the subscription",
  );
}

export function useSaveBillingDetails() {
  return useBillingMutation(
    (v: BillingDetailsParsed, orgId) => saveDemoBillingDetails(orgId, v),
    (v) => send<BillingOverview>("/billing/details", v, "PATCH"),
    "Billing details saved",
    "Couldn’t save the billing details",
  );
}
