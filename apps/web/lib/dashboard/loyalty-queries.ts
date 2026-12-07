"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type { LoyaltyInput, LoyaltyInputParsed, LoyaltyProgram } from "./contracts";
import { DEMO_LOYALTY, loyaltyStats } from "./demo-coupons";
import { demoState as demoRewards } from "./reward-queries";

const delay = <T>(v: T, ms = 250) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

/* Per demo organisation, for this browser session only. */
const demoPrograms = structuredClone(DEMO_LOYALTY);

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

function build(orgId: string): LoyaltyProgram | null {
  const p = demoPrograms[orgId];
  if (!p) return null;
  const { members, stats } = loyaltyStats(p, demoRewards(orgId).ledger);
  return structuredClone({
    ...p,
    tiers: p.tiers.map((t, i) => ({ ...t, members: members[i] })),
    stats,
  });
}

export function useLoyaltyProgram() {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["loyalty", orgKey],
    queryFn: () =>
      demo ? delay(build(orgId)) : apiFetch<LoyaltyProgram | null>("/loyalty/program"),
  });
}

export function programToInput(p: LoyaltyProgram): LoyaltyInput {
  return {
    name: p.name,
    qualifyBy: p.qualifyBy,
    expiryEnabled: p.expiry.enabled,
    expiryMonths: p.expiry.months,
    tiers: p.tiers.map((t) => ({
      id: t.id,
      name: t.name,
      threshold: t.threshold,
      multiplier: t.multiplier,
      benefits: t.benefits.map((text) => ({ text })),
    })),
    rules: p.rules.map((r) => ({
      event: r.event,
      enabled: r.enabled,
      points: r.points,
      capped: r.dailyCap !== null,
      dailyCap: r.dailyCap ?? 100,
    })),
  };
}

function payload(i: LoyaltyInputParsed) {
  return {
    name: i.name,
    qualifyBy: i.qualifyBy,
    expiry: { enabled: i.expiryEnabled, months: i.expiryMonths },
    tiers: i.tiers.map((t) => ({
      id: t.id,
      name: t.name,
      threshold: t.threshold,
      multiplier: t.multiplier,
      benefits: t.benefits.map((b) => b.text).filter(Boolean),
    })),
    rules: i.rules.map((r) => ({
      event: r.event,
      enabled: r.enabled,
      points: r.points,
      dailyCap: r.capped ? r.dailyCap : null,
    })),
  };
}

/** Saves programme settings. Tier moves are recalculated by the API from the ledger. */
export function useSaveLoyalty() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: LoyaltyInputParsed) => {
      const body = payload(input);
      if (!demo) {
        return apiFetch<LoyaltyProgram>("/loyalty/program", {
          method: "PUT",
          body: JSON.stringify(body),
        });
      }
      demoPrograms[orgId] = { ...body, updatedAt: new Date().toISOString().slice(0, 10) };
      return delay(build(orgId)!);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["loyalty"] });
      toast.success("Loyalty programme saved", demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the programme", { description: e.message }),
  });
}

/** Read-only view of the demo programme, for other demo stores (e.g. customers). */
export function demoLoyaltySnapshot(orgId: string) {
  return demoPrograms[orgId] ?? null;
}
