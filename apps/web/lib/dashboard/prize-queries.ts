"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";

/** Mirrors `PrizeView` in apps/api/src/campaigns/engines.service.ts. */
export interface CampaignPrize {
  id: string;
  label: string;
  reward: { id: string; name: string; status: string };
  chancePercent: number;
  quantity: number | null;
  awarded: number;
  remaining: number | null;
}

export interface PrizeInput {
  id?: string;
  rewardId: string;
  label: string;
  chancePercent: number;
  quantity: number | null;
}

/** Scan & win and spin & win campaigns have a prize table. */
export const INSTANT_WIN_TYPES = new Set(["scan_and_win", "spin_and_win"]);

export function useCampaignPrizes(id: string | undefined, enabled: boolean) {
  const { demo, org } = useWorkspace();
  return useQuery({
    queryKey: ["campaign", demo ? (org?.id ?? "demo") : "live", id, "prizes"],
    enabled: !!id && enabled,
    queryFn: () =>
      demo
        ? Promise.resolve({ items: [] as CampaignPrize[] })
        : apiFetch<{ items: CampaignPrize[] }>(`/campaigns/${id}/prizes`),
  });
}

export function useSaveCampaignPrizes() {
  const { demo } = useWorkspace();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; prizes: PrizeInput[] }) => {
      if (demo) throw new Error("Prizes can’t be saved in demo mode.");
      return apiFetch<{ items: CampaignPrize[] }>(`/campaigns/${v.id}/prizes`, {
        method: "PUT",
        body: JSON.stringify({ prizes: v.prizes }),
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["campaign"] });
      toast.success("Prizes saved", { description: "They apply from the next play." });
    },
    onError: (e) => toast.error("Couldn’t save the prizes", { description: e.message }),
  });
}
