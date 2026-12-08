"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  CounterCustomer,
  CounterEvent,
  PickupLookup,
  RewardClaim,
  VisitRequest,
} from "./contracts";
import {
  checkInDemo,
  decideDemoVisit,
  demoCounterActivity,
  demoVisitQueue,
  lookupDemoMember,
  lookupDemoPickup,
  redeemDemoPickup,
} from "./demo-counter";

/*
 * Proposed API (M5). All need redemptions.verify at the location's business; the API checks the
 * staff member belongs there and records who did what.
 *   GET  /counter/visits?locationId           POST /counter/visits/:id/decision { decision, reason }
 *   GET  /counter/members/:code?locationId    POST /counter/check-ins { customerId, locationId }
 *   GET  /counter/pickups/:code?locationId    POST /counter/pickups/:code/redeem { locationId }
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
    mutationFn: (v: { id: string; decision: "confirmed" | "rejected"; reason: string | null }) =>
      demo
        ? demoCall(() => decideDemoVisit(orgId, v.id, v.decision, v.reason))
        : apiFetch<VisitRequest>(`/counter/visits/${enc(v.id)}/decision`, {
            method: "POST",
            body: JSON.stringify({ decision: v.decision, reason: v.reason }),
          }),
    onSuccess: (r) => {
      invalidate("customers", "customer");
      toast.success(
        r.status === "confirmed" ? `Visit confirmed for ${r.customer.label}` : "Visit rejected",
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
    mutationFn: (v: { customerId: string; locationId: string }) =>
      demo
        ? demoCall(() => checkInDemo(orgId, v.customerId, v.locationId))
        : apiFetch<{ label: string }>("/counter/check-ins", {
            method: "POST",
            body: JSON.stringify(v),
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
        : apiFetch<PickupLookup>(`/counter/pickups/${enc(v.code)}`, {
            query: { locationId: v.locationId },
          }),
  });
}

export function useRedeemPickup() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { code: string; locationId: string }) =>
      demo
        ? demoCall(() => redeemDemoPickup(orgId, v.code, v.locationId))
        : apiFetch<RewardClaim>(`/counter/pickups/${enc(v.code)}/redeem`, {
            method: "POST",
            body: JSON.stringify({ locationId: v.locationId }),
          }),
    onSuccess: (c) => {
      invalidate("reward-claims", "reward-redemptions", "rewards", "reward");
      toast.success(`${c.reward.name} handed over`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t redeem it", { description: e.message }),
  });
}
