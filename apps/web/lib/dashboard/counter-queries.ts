"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  CounterCustomer,
  CounterEvent,
  CouponLookup,
  PickupLookup,
  VisitRequest,
} from "./contracts";
import {
  checkInDemo,
  decideDemoVisit,
  demoCounterActivity,
  demoVisitQueue,
  lookupDemoCoupon,
  lookupDemoMember,
  lookupDemoPickup,
  redeemDemoCoupon,
  redeemDemoPickup,
} from "./demo-counter";

/*
 * API. All need redemptions.verify at the location's business; the API checks the staff member
 * works there and records who did what.
 *   GET  /counter/visits?locationId           POST /visit-claims/:id/(confirm|reject) { reason }
 *   GET  /counter/members/:code?locationId    POST /counter/check-ins { code, locationId }
 *   GET  /redemptions/lookup?code&locationId  POST /redemptions { staffCode, locationId }
 *   GET  /counter/coupons/:code?locationId    POST /counter/coupon-redemptions { code, locationId, memberCode }
 *   GET  /counter/activity?locationId
 * Redeeming is atomic and idempotent per claim, so a code can't be accepted twice.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const demoCall = <T>(fn: () => T, ms?: number) =>
  new Promise<T>((r) => r(fn())).then((v) => delay(v, ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const enc = encodeURIComponent;

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgId: org?.id ?? "", orgKey: demo ? (org?.id ?? "demo") : "live" };
}

export function useVisitQueue(locationId: string | null) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["counter-visits", orgKey, locationId],
    queryFn: () =>
      demo
        ? demoCall(() => demoVisitQueue(orgId, locationId))
        : apiFetch<{ items: VisitRequest[] }>("/counter/visits", {
            query: { locationId: locationId ?? undefined },
          }).then((r) => r.items),
    refetchInterval: demo ? false : 15_000,
  });
}

export function useCounterActivity(locationId: string | null) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["counter-activity", orgKey, locationId],
    queryFn: () =>
      demo
        ? demoCall(() => demoCounterActivity(orgId, locationId), 150)
        : apiFetch<{ items: CounterEvent[] }>("/counter/activity", {
            query: { locationId: locationId ?? undefined },
          }).then((r) => r.items),
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: string[]) => {
    for (const k of ["counter-visits", "counter-activity", ...keys])
      qc.invalidateQueries({ queryKey: [k] });
  };
}

export function useDecideVisit() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: {
      id: string;
      customer: string;
      decision: "confirmed" | "rejected";
      reason: string | null;
    }) =>
      demo
        ? demoCall(() => decideDemoVisit(orgId, v.id, v.decision, v.reason))
        : apiFetch<unknown>(
            `/visit-claims/${enc(v.id)}/${v.decision === "confirmed" ? "confirm" : "reject"}`,
            // The API doesn't take a reason yet; it's sent so the player can be told why.
            { method: "POST", body: JSON.stringify({ reason: v.reason }) },
          ),
    onSuccess: (_r, v) => {
      invalidate("customers", "customer");
      toast.success(
        v.decision === "confirmed" ? `Visit confirmed for ${v.customer}` : "Visit rejected",
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t record that", { description: e.message }),
  });
}

/** Lookups are mutations: they run on submit, not on every keystroke. */
export function useLookupMember() {
  const { demo, orgId } = useMode();
  return useMutation({
    mutationFn: (v: { code: string; locationId: string }) =>
      demo
        ? demoCall(() => lookupDemoMember(orgId, v.code, v.locationId), 200)
        : apiFetch<CounterCustomer>(`/counter/members/${enc(v.code)}`, {
            query: { locationId: v.locationId },
          }),
  });
}

export function useCheckIn() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { customerId: string; memberCode: string; locationId: string }) =>
      demo
        ? demoCall(() => checkInDemo(orgId, v.customerId, v.locationId))
        : apiFetch<{ label: string }>("/counter/check-ins", {
            method: "POST",
            // The API checks the member code again, so staff can only check in who they looked up.
            body: JSON.stringify({ code: v.memberCode, locationId: v.locationId }),
            headers: { "Idempotency-Key": crypto.randomUUID() },
          }),
    onSuccess: (r) => {
      invalidate("customers", "customer");
      toast.success(`${r.label} checked in`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t check them in", { description: e.message }),
  });
}

export function useLookupPickup() {
  const { demo, orgId } = useMode();
  return useMutation({
    mutationFn: (v: { code: string; locationId: string }) =>
      demo
        ? demoCall(() => lookupDemoPickup(orgId, v.code, v.locationId), 200)
        : apiFetch<PickupLookup>("/redemptions/lookup", {
            query: { code: v.code, locationId: v.locationId },
          }),
  });
}

export function useRedeemPickup() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { code: string; locationId: string; reward: string }) =>
      demo
        ? demoCall(() => redeemDemoPickup(orgId, v.code, v.locationId))
        : apiFetch<unknown>("/redemptions", {
            method: "POST",
            body: JSON.stringify({ staffCode: v.code, locationId: v.locationId }),
            headers: { "Idempotency-Key": crypto.randomUUID() },
          }),
    onSuccess: (_r, v) => {
      invalidate("reward-claims", "reward-redemptions", "rewards", "reward");
      toast.success(`${v.reward} handed over`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t redeem it", { description: e.message }),
  });
}

export function useLookupCoupon() {
  const { demo, orgId } = useMode();
  return useMutation({
    mutationFn: (v: { code: string; locationId: string }) =>
      demo
        ? demoCall(() => lookupDemoCoupon(orgId, v.code, v.locationId), 200)
        : apiFetch<CouponLookup>(`/counter/coupons/${enc(v.code)}`, {
            query: { locationId: v.locationId },
          }),
  });
}

export function useRedeemCoupon() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: {
      code: string;
      locationId: string;
      memberCode: string | null;
      name: string;
    }) =>
      demo
        ? demoCall(() => redeemDemoCoupon(orgId, v.code, v.locationId, v.memberCode))
        : apiFetch<unknown>("/counter/coupon-redemptions", {
            method: "POST",
            body: JSON.stringify({
              code: v.code,
              locationId: v.locationId,
              memberCode: v.memberCode,
            }),
            headers: { "Idempotency-Key": crypto.randomUUID() },
          }),
    onSuccess: (_r, v) => {
      invalidate("coupons", "coupon", "coupon-codes", "coupon-analytics", "customers", "customer");
      toast.success(`${v.name} accepted`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t accept the coupon", { description: e.message }),
  });
}
