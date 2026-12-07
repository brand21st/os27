"use client";

import { useQuery } from "@tanstack/react-query";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type { BusinessActivity, LocationActivity } from "./contracts";
import { demoBusinessActivity, demoLocationActivity } from "./demo-places";

const delay = <T>(v: T, ms = 350) => new Promise<T>((r) => setTimeout(() => r(v), ms));

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

/** What happens at one location: codes, checkpoints, pickups, coupon uses, customers. */
export function useLocationActivity(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["location", orgKey, id, "activity"],
    queryFn: () =>
      demo
        ? delay(demoLocationActivity(orgId, id))
        : apiFetch<LocationActivity>(`/locations/${encodeURIComponent(id)}/activity`),
  });
}

/** Rewards, coupons and customers across all of a business's locations. */
export function useBusinessActivity(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["business", orgKey, id, "activity"],
    queryFn: () =>
      demo
        ? delay(demoBusinessActivity(orgId, id))
        : apiFetch<BusinessActivity>(`/businesses/${encodeURIComponent(id)}/activity`),
  });
}
