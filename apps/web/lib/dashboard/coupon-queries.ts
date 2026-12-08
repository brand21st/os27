"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import type {
  CouponAnalytics,
  CouponCode,
  CouponInputParsed,
  CouponKind,
  CouponStatus,
  CouponSummary,
  Paged,
} from "./contracts";
import { DEMO_CAMPAIGNS } from "./demo";
import { buildDemoCoupons, codesFromClaims, makeCode, type DemoCouponsState } from "./demo-coupons";
import { DEMO_NOW } from "./demo-rewards";
import { toCsv } from "./format";
import { demoNetworkSnapshot } from "./network-queries";
import { PAGE_SIZE, demoState as demoRewards } from "./reward-queries";

const delay = <T>(v: T, ms = 250) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const DAY = 86_400_000;

let store: Record<string, DemoCouponsState> | null = null;
function demoState(orgId: string): DemoCouponsState {
  store ??= buildDemoCoupons();
  return (store[orgId] ??= { coupons: [], codes: {} });
}

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

/** Codes for a demo coupon. Reward-issued coupons read them from the reward's claims. */
function codesOf(orgId: string, c: DemoCouponsState["coupons"][number]): CouponCode[] {
  if (c.source.kind === "reward")
    return codesFromClaims(c.code, demoRewards(orgId).claims, c.source.id);
  return demoState(orgId).codes[c.id] ?? [];
}

function summarise(orgId: string, c: DemoCouponsState["coupons"][number]): CouponSummary {
  const codes = codesOf(orgId, c);
  return structuredClone({
    ...c,
    stats: {
      issued: codes.length,
      redeemed: codes.filter((x) => x.status === "redeemed").length,
      // Expired and void codes both can no longer be used.
      expired: codes.filter((x) => x.status === "expired" || x.status === "void").length,
    },
  });
}

/* ---------- Queries ---------- */

export interface CouponListParams {
  q: string;
  status: CouponStatus | "all";
  kind: CouponKind | "reward" | "all";
}

export function useCoupons(params: CouponListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["coupons", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<{ items: CouponSummary[] }>("/coupons", {
          query: {
            q: params.q || undefined,
            status: params.status === "all" ? undefined : params.status,
            kind: params.kind === "all" ? undefined : params.kind,
          },
        }).then((r) => r.items);
      }
      const q = params.q.toLowerCase();
      return delay(
        demoState(orgId)
          .coupons.filter(
            (c) =>
              (params.status === "all" || c.status === params.status) &&
              (params.kind === "all" ||
                (params.kind === "reward"
                  ? c.source.kind === "reward"
                  : c.kind === params.kind && c.source.kind === "manual")) &&
              (!q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)),
          )
          .map((c) => summarise(orgId, c)),
      );
    },
    placeholderData: keepPreviousData,
  });
}

export function useCoupon(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["coupon", orgKey, id],
    queryFn: () => {
      if (!demo) return apiFetch<CouponSummary>(`/coupons/${encodeURIComponent(id)}`);
      const c = demoState(orgId).coupons.find((x) => x.id === id);
      if (!c) throw new ApiError("not-implemented", "Coupon not found", 404, "NOT_FOUND");
      return delay(summarise(orgId, c));
    },
  });
}

export interface CodeListParams {
  q: string;
  status: CouponCode["status"] | "all";
  page: number;
}

export function useCouponCodes(id: string, params: CodeListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["coupon-codes", orgKey, id, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<Paged<CouponCode>>(`/coupons/${encodeURIComponent(id)}/codes`, {
          query: {
            q: params.q || undefined,
            status: params.status === "all" ? undefined : params.status,
            page: params.page,
            pageSize: PAGE_SIZE,
          },
        });
      }
      const c = demoState(orgId).coupons.find((x) => x.id === id);
      const q = params.q.toLowerCase();
      const items = (c ? codesOf(orgId, c) : []).filter(
        (x) =>
          (params.status === "all" || x.status === params.status) &&
          (!q ||
            x.code.toLowerCase().includes(q) ||
            (x.customer?.label.toLowerCase().includes(q) ?? false)),
      );
      return delay(
        structuredClone({
          items: items.slice((params.page - 1) * PAGE_SIZE, params.page * PAGE_SIZE),
          total: items.length,
        }),
      );
    },
    placeholderData: keepPreviousData,
  });
}

export function useCouponAnalytics(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["coupon-analytics", orgKey, id],
    queryFn: () => {
      if (!demo)
        return apiFetch<CouponAnalytics>(`/coupons/${encodeURIComponent(id)}/analytics`, {
          query: { days: 30 },
        });
      const c = demoState(orgId).coupons.find((x) => x.id === id);
      const codes = c ? codesOf(orgId, c) : [];
      const days = new Map<string, number>();
      for (let i = 29; i >= 0; i--)
        days.set(new Date(DEMO_NOW - i * DAY).toISOString().slice(0, 10), 0);
      const byLoc = new Map<string, { id: string; name: string; redeemed: number }>();
      for (const x of codes) {
        if (x.status !== "redeemed" || !x.redeemedAt) continue;
        const d = x.redeemedAt.slice(0, 10);
        if (days.has(d)) days.set(d, days.get(d)! + 1);
        const key = x.location?.id ?? "app";
        const cur = byLoc.get(key) ?? { id: key, name: x.location?.name ?? "In app", redeemed: 0 };
        cur.redeemed++;
        byLoc.set(key, cur);
      }
      return delay({
        series: [...days].map(([date, redeemed]) => ({ date, redeemed })),
        byLocation: [...byLoc.values()].sort((a, b) => b.redeemed - a.redeemed),
      });
    },
  });
}

/* ---------- Mutations ---------- */

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ["coupons", "coupon", "coupon-codes", "coupon-analytics"])
    qc.invalidateQueries({ queryKey: [key] });
}

export function useCreateCoupon() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (i: CouponInputParsed) => {
      const body = {
        name: i.name,
        kind: i.kind,
        code: i.code,
        quantity: i.kind === "single_use" ? i.quantity : null,
        discount: {
          kind: i.discountKind,
          value: i.discountValue,
          minSpend: i.minSpend || null,
        },
        businessIds: i.scope === "all" ? null : i.businessIds,
        campaignId: i.campaignId || null,
        validFrom: i.validFrom || null,
        validUntil: i.validUntil || null,
        usageLimit: i.kind === "shared" && i.limited ? i.usageLimit : null,
        perCustomer: i.kind === "shared" ? i.perCustomer : 1,
      };
      if (!demo) {
        return apiFetch<CouponSummary>("/coupons", {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const s = demoState(orgId);
      if (s.coupons.some((c) => c.code === i.code && c.status !== "ended"))
        throw new Error(`The code ${i.code} is already in use.`);
      const net = demoNetworkSnapshot(orgId);
      const id = `cp-${Date.now()}`;
      const now = new Date().toISOString();
      s.coupons.unshift({
        id,
        name: body.name,
        kind: body.kind,
        code: body.code,
        source: { kind: "manual" },
        discount: body.discount,
        businesses:
          body.businessIds === null
            ? "all"
            : body.businessIds.map((b) => ({
                id: b,
                name: net.businesses.find((x) => x.id === b)?.name ?? b,
              })),
        campaign: body.campaignId
          ? {
              id: body.campaignId,
              name: DEMO_CAMPAIGNS.find((c) => c.id === body.campaignId)?.name ?? body.campaignId,
            }
          : null,
        status: "active",
        validFrom: body.validFrom,
        validUntil: body.validUntil,
        usageLimit: body.usageLimit,
        perCustomer: body.perCustomer,
        createdAt: now.slice(0, 10),
      });
      s.codes[id] =
        i.kind === "single_use"
          ? Array.from({ length: i.quantity }, () => ({
              code: makeCode(i.code, Math.random),
              status: "issued" as const,
              customer: null,
              issuedAt: now,
              redeemedAt: null,
              location: null,
              verifiedBy: null,
            }))
          : [];
      return delay(summarise(orgId, s.coupons[0]));
    },
    onSuccess: (c) => {
      invalidate(qc);
      toast.success(`${c.name} created`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t create the coupon", { description: e.message }),
  });
}

const STATUS_COPY: Record<CouponStatus, string> = {
  active: "Coupon resumed",
  paused: "Coupon paused",
  ended: "Coupon ended",
};

export function useSetCouponStatus() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: CouponStatus }) => {
      if (!demo) {
        return apiFetch<CouponSummary>(`/coupons/${encodeURIComponent(id)}/status`, {
          method: "POST",
          body: JSON.stringify({ status }),
        });
      }
      const c = demoState(orgId).coupons.find((x) => x.id === id);
      if (!c) throw new Error("Coupon not found");
      if (c.source.kind === "reward") throw new Error("This coupon is managed by its reward.");
      c.status = status;
      if (status === "ended")
        for (const x of demoState(orgId).codes[id] ?? [])
          if (x.status === "issued") x.status = "void";
      return delay(summarise(orgId, c), 200);
    },
    onSuccess: (_c, v) => {
      invalidate(qc);
      toast.success(STATUS_COPY[v.status], demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t change the coupon", { description: e.message }),
  });
}

export function useIssueCodes() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, quantity }: { id: string; quantity: number }) => {
      if (!demo) {
        return apiFetch<CouponSummary>(`/coupons/${encodeURIComponent(id)}/codes`, {
          method: "POST",
          body: JSON.stringify({ quantity }),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const c = demoState(orgId).coupons.find((x) => x.id === id);
      if (!c || c.kind !== "single_use" || c.source.kind !== "manual")
        throw new Error("Codes can only be added to a single-use coupon you created.");
      const now = new Date().toISOString();
      const list = (demoState(orgId).codes[id] ??= []);
      list.unshift(
        ...Array.from({ length: quantity }, () => ({
          code: makeCode(c.code, Math.random),
          status: "issued" as const,
          customer: null,
          issuedAt: now,
          redeemedAt: null,
          location: null,
          verifiedBy: null,
        })),
      );
      return delay(summarise(orgId, c));
    },
    onSuccess: (_c, v) => {
      invalidate(qc);
      toast.success(`${v.quantity} codes added`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Codes weren’t added", { description: e.message }),
  });
}

/** CSV of every code with its status. In live mode the API streams it. */
export function useExportCodes() {
  const { demo, orgId } = useMode();
  return useMutation({
    mutationFn: async (id: string) => {
      if (!demo) {
        return apiFetch<{ csv: string }>(`/coupons/${encodeURIComponent(id)}/codes/export`).then(
          (r) => r.csv,
        );
      }
      const c = demoState(orgId).coupons.find((x) => x.id === id);
      const codes = c ? codesOf(orgId, c) : [];
      return toCsv([
        ["code", "status", "customer", "issued_at", "redeemed_at", "location"],
        ...codes.map((x) => [
          x.code,
          x.status,
          x.customer?.label ?? null,
          x.issuedAt,
          x.redeemedAt,
          x.location?.name ?? null,
        ]),
      ]);
    },
    onError: (e) => toast.error("Export failed", { description: e.message }),
  });
}

/** The demo coupon store itself, so the demo counter can accept codes from it. */
export function demoCouponStore(orgId: string): DemoCouponsState {
  return demoState(orgId);
}

/** Read-only view of the demo coupons, for other demo stores (e.g. campaign links). */
export function demoCouponsSnapshot(orgId: string): readonly DemoCouponsState["coupons"][number][] {
  return demoState(orgId).coupons;
}

/** Redeemed codes of manual coupons, with who used them. Reward codes come from claims. */
export function demoCouponRedemptions(orgId: string) {
  const s = demoState(orgId);
  return s.coupons
    .filter((c) => c.source.kind === "manual")
    .flatMap((c) =>
      (s.codes[c.id] ?? [])
        .filter((x) => x.status === "redeemed" && x.customer && x.redeemedAt)
        .map((x) => ({
          coupon: { id: c.id, name: c.name },
          code: x.code,
          customer: x.customer!,
          redeemedAt: x.redeemedAt!,
          location: x.location,
          verifiedBy: x.verifiedBy,
        })),
    );
}
