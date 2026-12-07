"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import type {
  ClaimStatus,
  LedgerEntry,
  LedgerReason,
  Paged,
  Reward,
  RewardClaim,
  RewardInputParsed,
  RewardInput,
  RewardStatus,
  RewardType,
} from "./contracts";
import { DEMO_NOW, buildDemoRewards, deriveInventory, type DemoRewardsState } from "./demo-rewards";
import { DEMO_HUNTS } from "./demo-hunts";
import { DEMO_CAMPAIGNS } from "./demo";
import { demoNetworkSnapshot } from "./network-queries";

const delay = <T>(v: T, ms = 250) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
export const PAGE_SIZE = 25;

/* Per demo organisation, for this browser session only. Built on first use. */
let demoStore: Record<string, DemoRewardsState> | null = null;
/** Shared with the loyalty and coupon pages, so their numbers agree. */
export function demoState(orgId: string): DemoRewardsState {
  demoStore ??= buildDemoRewards();
  return (demoStore[orgId] ??= { rewards: [], claims: [], ledger: [] });
}

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

function toReward(s: DemoRewardsState, r: DemoRewardsState["rewards"][number]): Reward {
  const { total, ...rest } = r;
  return structuredClone({ ...rest, inventory: deriveInventory(total, s.claims, r.id) });
}

function page<T>(items: T[], p: number): Paged<T> {
  return { items: items.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE), total: items.length };
}

const matches = (q: string, ...fields: (string | null | undefined)[]) =>
  !q || fields.some((f) => f?.toLowerCase().includes(q));

/* ---------- Form <-> API ---------- */

export function rewardToInput(r: Reward | null): RewardInput {
  return {
    name: r?.name ?? "",
    description: r?.description ?? "",
    type: r?.type ?? "physical_gift",
    pointsCost: r?.pointsCost ?? 0,
    discountKind: r?.discount?.kind ?? "percent",
    discountValue: r?.discount?.value ?? 10,
    minSpend: r?.discount?.minSpend ?? 0,
    pointsAmount: r?.pointsAmount ?? 100,
    sponsor: r?.sponsor ?? "",
    fulfilment: r?.fulfilment ?? "pickup",
    redeemAt: r?.redeemAt.map((l) => l.id) ?? [],
    unlimited: r ? r.inventory.total === null : false,
    total: r?.inventory.total ?? 100,
    perCustomerLimit: r?.perCustomerLimit ?? 1,
    claimValidDays: r?.claimValidDays ?? 7,
    validFrom: r?.validFrom ?? "",
    validUntil: r?.validUntil ?? "",
    match: r?.eligibility.match ?? "all",
    rules:
      r?.eligibility.rules.map((x) => ({
        type: x.type,
        min: x.min ?? undefined,
        days: x.days ?? undefined,
        refId: x.refId ?? "",
      })) ?? [],
  };
}

const REF_RULES = new Set(["campaign_joined", "hunt_completed", "loyalty_tier"]);

export function rewardPayload(i: RewardInputParsed) {
  return {
    name: i.name,
    description: i.description,
    type: i.type,
    pointsCost: i.pointsCost,
    discount:
      i.type === "discount_coupon"
        ? { kind: i.discountKind, value: i.discountValue, minSpend: i.minSpend || null }
        : null,
    pointsAmount: i.type === "points" ? i.pointsAmount : null,
    sponsor: i.type === "sponsor" ? i.sponsor : null,
    fulfilment: i.type === "points" ? "automatic" : i.fulfilment,
    redeemAt: i.fulfilment === "pickup" && i.type !== "points" ? i.redeemAt : [],
    total: i.unlimited ? null : i.total,
    perCustomerLimit: i.perCustomerLimit,
    claimValidDays: i.claimValidDays,
    validFrom: i.validFrom || null,
    validUntil: i.validUntil || null,
    eligibility: {
      match: i.match,
      rules: i.rules.map((r) => ({
        type: r.type,
        min: REF_RULES.has(r.type) ? null : (r.min ?? null),
        days:
          r.type === "verified_visits" || r.type === "verified_purchases" ? r.days || null : null,
        refId: REF_RULES.has(r.type) ? r.refId : null,
      })),
    },
  } as const;
}

/* ---------- Queries ---------- */

export interface RewardListParams {
  q: string;
  type: RewardType | "all";
  status: RewardStatus | "all";
}

export function useRewards(params: RewardListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["rewards", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<{ items: Reward[] }>("/rewards", {
          query: {
            q: params.q || undefined,
            type: params.type === "all" ? undefined : params.type,
            status: params.status === "all" ? undefined : params.status,
          },
        }).then((r) => r.items);
      }
      const s = demoState(orgId);
      const q = params.q.toLowerCase();
      return delay(
        s.rewards
          .filter(
            (r) =>
              (params.type === "all" || r.type === params.type) &&
              (params.status === "all" ? r.status !== "archived" : r.status === params.status) &&
              matches(q, r.name, r.sponsor),
          )
          .map((r) => toReward(s, r)),
      );
    },
    placeholderData: keepPreviousData,
  });
}

export function useReward(id: string | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["reward", orgKey, id],
    enabled: !!id,
    queryFn: () => {
      if (!demo) return apiFetch<Reward>(`/rewards/${encodeURIComponent(id!)}`);
      const s = demoState(orgId);
      const r = s.rewards.find((x) => x.id === id);
      if (!r) throw new ApiError("not-implemented", "Reward not found", 404, "NOT_FOUND");
      return delay(toReward(s, r));
    },
  });
}

export interface ClaimListParams {
  q: string;
  status: ClaimStatus | "all";
  rewardId: string;
  page: number;
}

export function useClaims(params: ClaimListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["reward-claims", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<Paged<RewardClaim>>("/rewards/claims", {
          query: {
            q: params.q || undefined,
            status: params.status === "all" ? undefined : params.status,
            rewardId: params.rewardId === "all" ? undefined : params.rewardId,
            page: params.page,
            pageSize: PAGE_SIZE,
          },
        });
      }
      const q = params.q.toLowerCase();
      const items = demoState(orgId).claims.filter(
        (c) =>
          (params.status === "all" || c.status === params.status) &&
          (params.rewardId === "all" || c.reward.id === params.rewardId) &&
          matches(q, c.customer.label, c.id, c.reward.name),
      );
      return delay(structuredClone(page(items, params.page)));
    },
    placeholderData: keepPreviousData,
  });
}

export interface RedemptionListParams {
  rewardId: string;
  locationId: string;
  page: number;
}

export function useRedemptions(params: RedemptionListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["reward-redemptions", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<Paged<RewardClaim>>("/rewards/redemptions", {
          query: {
            rewardId: params.rewardId === "all" ? undefined : params.rewardId,
            locationId: params.locationId === "all" ? undefined : params.locationId,
            page: params.page,
            pageSize: PAGE_SIZE,
          },
        });
      }
      const items = demoState(orgId)
        .claims.filter(
          (c) =>
            c.status === "redeemed" &&
            (params.rewardId === "all" || c.reward.id === params.rewardId) &&
            (params.locationId === "all" ||
              (params.locationId === "online"
                ? !c.location
                : c.location?.id === params.locationId)),
        )
        .sort((a, b) => (b.redeemedAt ?? "").localeCompare(a.redeemedAt ?? ""));
      return delay(structuredClone(page(items, params.page)));
    },
    placeholderData: keepPreviousData,
  });
}

export interface LedgerParams {
  q: string;
  reason: LedgerReason | "all";
  page: number;
}

export function useLedger(params: LedgerParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["points-ledger", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<Paged<LedgerEntry>>("/points/ledger", {
          query: {
            q: params.q || undefined,
            reason: params.reason === "all" ? undefined : params.reason,
            page: params.page,
            pageSize: PAGE_SIZE,
          },
        });
      }
      const q = params.q.toLowerCase();
      const items = demoState(orgId).ledger.filter(
        (e) =>
          (params.reason === "all" || e.reason === params.reason) &&
          matches(q, e.customer.label, e.customer.id, e.source),
      );
      return delay(structuredClone(page(items, params.page)));
    },
    placeholderData: keepPreviousData,
  });
}

/** Options for the eligibility rule builder. */
export function useEligibilityRefs() {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["reward-eligibility-refs", orgKey],
    queryFn: () => {
      if (!demo) {
        return apiFetch<{
          campaigns: { id: string; name: string }[];
          hunts: { id: string; name: string }[];
        }>("/rewards/eligibility-options");
      }
      return delay({
        campaigns: DEMO_CAMPAIGNS.filter((c) => c.status !== "completed").map((c) => ({
          id: c.id,
          name: c.name,
        })),
        hunts: (DEMO_HUNTS[orgId] ?? []).map((h) => ({ id: h.id, name: h.name })),
      });
    },
    staleTime: 60_000,
  });
}

/* ---------- Mutations ---------- */

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ["rewards", "reward", "reward-claims", "reward-redemptions", "points-ledger"])
    qc.invalidateQueries({ queryKey: [key] });
}

const TIER_NAME: Record<string, string> = { bronze: "Bronze", silver: "Silver", gold: "Gold" };

export function useSaveReward() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id?: string; input: RewardInputParsed }) => {
      const payload = rewardPayload(input);
      if (!demo) {
        return apiFetch<Reward>(id ? `/rewards/${encodeURIComponent(id)}` : "/rewards", {
          method: id ? "PATCH" : "POST",
          body: JSON.stringify(payload),
          headers: id ? undefined : { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const s = demoState(orgId);
      const prev = id ? s.rewards.find((r) => r.id === id) : undefined;
      if (id && !prev) throw new Error("Reward not found");
      if (prev && payload.total !== null) {
        const inv = deriveInventory(prev.total, s.claims, prev.id);
        const held = inv.reserved + inv.claimed + inv.redeemed;
        if (payload.total < held)
          throw new Error(
            `Total can’t go below ${held}, the number already reserved, claimed or redeemed.`,
          );
      }
      const net = demoNetworkSnapshot(orgId);
      const refs = {
        campaigns: DEMO_CAMPAIGNS,
        hunts: DEMO_HUNTS[orgId] ?? [],
      };
      const next = {
        id: prev?.id ?? `r-${Date.now()}`,
        status: prev?.status ?? ("draft" as RewardStatus),
        ...payload,
        redeemAt: payload.redeemAt.map((lid) => ({
          id: lid,
          name: net.locations.find((l) => l.id === lid)?.name ?? lid,
        })),
        eligibility: {
          match: payload.eligibility.match,
          rules: payload.eligibility.rules.map((r) => ({
            ...r,
            refName:
              r.type === "campaign_joined"
                ? (refs.campaigns.find((c) => c.id === r.refId)?.name ?? null)
                : r.type === "hunt_completed"
                  ? (refs.hunts.find((h) => h.id === r.refId)?.name ?? null)
                  : r.type === "loyalty_tier"
                    ? (TIER_NAME[r.refId ?? ""] ?? null)
                    : null,
          })),
        },
        updatedAt: new Date().toISOString().slice(0, 10),
      };
      if (prev) Object.assign(prev, next);
      else s.rewards.unshift(next);
      return delay(toReward(s, prev ?? next));
    },
    onSuccess: (r, v) => {
      invalidate(qc);
      toast.success(
        v.id ? `${r.name} saved` : `${r.name} created as a draft`,
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t save the reward", { description: e.message }),
  });
}

const STATUS_COPY: Record<RewardStatus, string> = {
  active: "Reward is live",
  paused: "Reward paused",
  archived: "Reward archived",
  draft: "Reward moved to drafts",
};

export function useSetRewardStatus() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: RewardStatus }) => {
      if (!demo) {
        return apiFetch<Reward>(`/rewards/${encodeURIComponent(id)}/status`, {
          method: "POST",
          body: JSON.stringify({ status }),
        });
      }
      const s = demoState(orgId);
      const r = s.rewards.find((x) => x.id === id);
      if (!r) throw new Error("Reward not found");
      r.status = status;
      return delay(toReward(s, r), 200);
    },
    onSuccess: (_r, v) => {
      invalidate(qc);
      toast.success(STATUS_COPY[v.status], demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t change the status", { description: e.message }),
  });
}

/** Add or remove stock. The API applies it with a guarded UPDATE so stock never goes below what's held. */
export function useAdjustInventory() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, change, reason }: { id: string; change: number; reason: string }) => {
      if (!demo) {
        return apiFetch<Reward>(`/rewards/${encodeURIComponent(id)}/inventory`, {
          method: "POST",
          body: JSON.stringify({ change, reason }),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const s = demoState(orgId);
      const r = s.rewards.find((x) => x.id === id);
      if (!r) throw new Error("Reward not found");
      if (r.total === null) throw new Error("This reward has unlimited stock.");
      const inv = deriveInventory(r.total, s.claims, r.id);
      if (change < 0 && -change > (inv.available ?? 0))
        throw new Error(
          `Only ${inv.available} can be removed. The rest is reserved, claimed or redeemed.`,
        );
      r.total += change;
      return delay(toReward(s, r));
    },
    onSuccess: (_r, v) => {
      invalidate(qc);
      toast.success(
        v.change > 0 ? `Added ${v.change} to stock` : `Removed ${-v.change} from stock`,
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Stock wasn’t changed", { description: e.message }),
  });
}

/** Cancels a reserved or unredeemed claim: releases the item and refunds any points, in one transaction. */
export function useCancelClaim() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      if (!demo) {
        return apiFetch<RewardClaim>(`/rewards/claims/${encodeURIComponent(id)}/cancel`, {
          method: "POST",
          body: JSON.stringify({ reason }),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const s = demoState(orgId);
      const c = s.claims.find((x) => x.id === id);
      if (!c) throw new Error("Claim not found");
      if (c.status !== "reserved" && c.status !== "claimed")
        throw new Error(`This claim is already ${c.status}.`);
      const now = new Date(Math.max(Date.now(), DEMO_NOW)).toISOString();
      if (c.pointsSpent > 0) {
        const last = s.ledger.find((e) => e.customer.id === c.customer.id);
        s.ledger.unshift({
          id: `le-${s.ledger.length + 1}`,
          customer: c.customer,
          delta: c.pointsSpent,
          balanceAfter: (last?.balanceAfter ?? 0) + c.pointsSpent,
          reason: "claim_refund",
          source: `${c.reward.name} · ${reason}`,
          createdAt: now,
        });
      }
      c.status = "cancelled";
      c.cancelledReason = reason;
      c.pointsSpent = 0;
      return delay(structuredClone(c));
    },
    onSuccess: (c) => {
      invalidate(qc);
      toast.success(`Claim for ${c.customer.label} cancelled`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t cancel the claim", { description: e.message }),
  });
}
