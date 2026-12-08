"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import type {
  ConsentChannel,
  CustomerActivity,
  CustomerDetail,
  CustomerSummary,
  LoyaltyTierId,
  Page,
  PointsAdjustmentParsed,
  TimelineItem,
} from "./contracts";
import {
  adjustDemoPoints,
  demoCustomer,
  demoCustomers,
  demoTimeline,
  withdrawDemoConsent,
} from "./demo-customers";

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

const notFound = () => new ApiError("not-implemented", "Customer not found", 404, "NOT_FOUND");

export const CUSTOMER_PAGE_SIZE = 25;

export interface CustomerListParams {
  q: string;
  activity: CustomerActivity | "all";
  tier: LoyaltyTierId | "none" | "all";
  consent: "reachable" | "unreachable" | "all";
  sort: "recent" | "balance" | "earned" | "joined";
  page: number;
}

export interface CustomerTotals {
  customers: number;
  members: number;
  newThisWeek: number;
  /** Opted in to at least one marketing channel. */
  reachable: number;
}

export type CustomerPage = Page<CustomerSummary> & { totals: CustomerTotals };

const reachable = (c: CustomerSummary) => Object.values(c.consent).some(Boolean);

export function useCustomers(params: CustomerListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["customers", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<CustomerPage>("/customers", {
          query: {
            q: params.q || undefined,
            activity: params.activity === "all" ? undefined : params.activity,
            tier: params.tier === "all" ? undefined : params.tier,
            consent: params.consent === "all" ? undefined : params.consent,
            sort: params.sort,
            page: params.page,
            pageSize: CUSTOMER_PAGE_SIZE,
          },
        });
      }
      const all = demoCustomers(orgId);
      const q = params.q.toLowerCase();
      const items = all.filter(
        (c) =>
          (!q || c.label.toLowerCase().includes(q) || c.id.toLowerCase() === q) &&
          (params.activity === "all" || c.activity === params.activity) &&
          (params.tier === "all" ||
            (params.tier === "none" ? !c.loyalty : c.loyalty?.tierId === params.tier)) &&
          (params.consent === "all" || (params.consent === "reachable") === reachable(c)),
      );
      const key: Record<CustomerListParams["sort"], (c: CustomerSummary) => number | string> = {
        recent: (c) => c.lastActiveAt,
        joined: (c) => c.firstSeenAt,
        balance: (c) => c.loyalty?.balance ?? -1,
        earned: (c) => c.loyalty?.earned ?? -1,
      };
      const k = key[params.sort];
      items.sort((a, b) => {
        const x = k(a);
        const y = k(b);
        return x === y ? a.label.localeCompare(b.label) : x < y ? 1 : -1;
      });
      const start = (params.page - 1) * CUSTOMER_PAGE_SIZE;
      return delay<CustomerPage>({
        items: items.slice(start, start + CUSTOMER_PAGE_SIZE),
        page: params.page,
        pageSize: CUSTOMER_PAGE_SIZE,
        total: items.length,
        totals: {
          customers: all.length,
          members: all.filter((c) => c.loyalty).length,
          newThisWeek: all.filter((c) => c.activity === "new").length,
          reachable: all.filter(reachable).length,
        },
      });
    },
    placeholderData: keepPreviousData,
  });
}

export function useCustomer(id: string | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["customer", orgKey, id],
    enabled: !!id,
    queryFn: () => {
      if (!demo) return apiFetch<CustomerDetail>(`/customers/${id}`);
      const c = demoCustomer(orgId, id!);
      return c ? delay(c) : Promise.reject(notFound());
    },
  });
}

export function useCustomerTimeline(id: string | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["customer", orgKey, id, "timeline"],
    enabled: !!id,
    queryFn: () =>
      demo
        ? delay(demoTimeline(orgId, id!), 400)
        : apiFetch<{ items: TimelineItem[] }>(`/customers/${id}/timeline`).then((r) => r.items),
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["customers", "customer", "points-ledger", "loyalty", "audit-log"])
      qc.invalidateQueries({ queryKey: [k] });
  };
}

/** Writes one adjustment entry to the points ledger. Never edits an existing entry. */
export function useAdjustPoints() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: { id: string; input: PointsAdjustmentParsed }) => {
      const delta = v.input.direction === "add" ? v.input.points : -v.input.points;
      if (!demo) {
        return apiFetch(`/customers/${v.id}/points-adjustments`, {
          method: "POST",
          body: JSON.stringify({ delta, reason: v.input.reason }),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      return delay(adjustDemoPoints(orgId, v.id, delta, v.input.reason));
    },
    onSuccess: (_d, v) => {
      invalidate();
      toast.success(
        `${v.input.direction === "add" ? "Added" : "Removed"} ${v.input.points} points`,
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t adjust points", { description: e.message }),
  });
}

/** Records an opt-out on the customer's behalf. There is deliberately no opt-in action. */
export function useWithdrawConsent() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: { id: string; channel: ConsentChannel; note: string }) => {
      if (!demo) {
        return apiFetch(`/customers/${v.id}/consent/withdraw`, {
          method: "POST",
          body: JSON.stringify({ channel: v.channel, note: v.note }),
        });
      }
      return delay(withdrawDemoConsent(orgId, v.id, v.channel, v.note));
    },
    onSuccess: () => {
      invalidate();
      toast.success("Opt-out recorded", demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t record the opt-out", { description: e.message }),
  });
}
