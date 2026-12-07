"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import type {
  BusinessInput,
  BusinessStatus,
  BusinessSummary,
  LocationInput,
  LocationStatus,
  LocationSummary,
  Page,
} from "./contracts";
import { DEMO_BUSINESSES, DEMO_NETWORK_LOCATIONS } from "./demo-network";

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));

/* Demo stores are per demo organisation and live for the browser session only. */
const demoBusinesses: Record<string, BusinessSummary[]> = structuredClone(DEMO_BUSINESSES);
const demoLocations: Record<string, LocationSummary[]> = structuredClone(DEMO_NETWORK_LOCATIONS);

const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

function paginate<T>(items: T[], page: number, pageSize: number): Page<T> {
  const start = (page - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), page, pageSize, total: items.length };
}

/* ---------- Businesses ---------- */

export interface BusinessListParams {
  q: string;
  status: BusinessStatus | "all";
  category: string;
  page: number;
  pageSize: number;
}

export function useBusinesses(params: BusinessListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["businesses", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<Page<BusinessSummary>>("/businesses", {
          query: {
            q: params.q || undefined,
            status: params.status === "all" ? undefined : params.status,
            category: params.category === "all" ? undefined : params.category,
            page: params.page,
            pageSize: params.pageSize,
          },
        });
      }
      const q = params.q.toLowerCase();
      const items = (demoBusinesses[orgId] ?? []).filter(
        (b) =>
          b.status !== "archived" &&
          (params.status === "all" || b.status === params.status) &&
          (params.category === "all" || b.category === params.category) &&
          (!q || b.name.toLowerCase().includes(q) || b.slug.includes(q)),
      );
      return delay(paginate(items, params.page, params.pageSize));
    },
    placeholderData: keepPreviousData,
  });
}

export function useBusiness(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["business", orgKey, id],
    queryFn: () => {
      if (!demo) return apiFetch<BusinessSummary>(`/businesses/${encodeURIComponent(id)}`);
      const b = demoBusinesses[orgId]?.find((x) => x.id === id && x.status !== "archived");
      if (!b) throw new ApiError("not-implemented", "Business not found", 404, "NOT_FOUND");
      return delay(b);
    },
  });
}

export function useCreateBusiness() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: BusinessInput) => {
      const body = {
        ...input,
        contact: {
          phone: input.contact.phone || null,
          email: input.contact.email || null,
          website: input.contact.website || null,
        },
      };
      if (!demo) {
        return apiFetch<BusinessSummary>("/businesses", {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const list = demoBusinesses[orgId] ?? (demoBusinesses[orgId] = []);
      if (list.some((b) => b.slug === input.slug)) {
        throw new ApiError(
          "validation",
          "That URL slug is already used in this organisation",
          409,
          "CONFLICT",
        );
      }
      const created: BusinessSummary = {
        id: `b-${Date.now()}`,
        slug: input.slug,
        name: input.name,
        category: input.category,
        description: input.description || null,
        status: "active",
        createdAt: new Date().toISOString().slice(0, 10),
        logoUrl: null,
        contact: body.contact,
        openingHours: null,
        stats: { locations: 0, activeCampaigns: 0, verifiedVisits30d: null },
      };
      list.unshift(created);
      return delay(created);
    },
    onSuccess: (b) => {
      qc.invalidateQueries({ queryKey: ["businesses"] });
      toast.success(`${b.name} added`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t add the business", { description: e.message }),
  });
}

export type BusinessAction = "approve" | "suspend" | "reactivate" | "archive";
const NEXT_STATUS: Record<BusinessAction, BusinessStatus> = {
  approve: "active",
  suspend: "suspended",
  reactivate: "active",
  archive: "archived",
};
const ACTION_COPY: Record<BusinessAction, string> = {
  approve: "Merchant approved",
  suspend: "Business suspended",
  reactivate: "Business reactivated",
  archive: "Business archived",
};

export function useBusinessAction() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: BusinessAction }) => {
      if (!demo) {
        return apiFetch<BusinessSummary>(`/businesses/${encodeURIComponent(id)}/${action}`, {
          method: "POST",
        });
      }
      const b = demoBusinesses[orgId]?.find((x) => x.id === id);
      if (!b) throw new Error("Business not found");
      b.status = NEXT_STATUS[action];
      return delay({ ...b }, 200);
    },
    onSuccess: (_b, v) => {
      qc.invalidateQueries({ queryKey: ["businesses"] });
      qc.invalidateQueries({ queryKey: ["business"] });
      toast.success(ACTION_COPY[v.action], demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Action failed", { description: e.message }),
  });
}

/* ---------- Locations ---------- */

export interface LocationListParams {
  q: string;
  businessId: string;
  status: LocationStatus | "all";
}

export function useLocations(params: LocationListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["locations", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<{ items: LocationSummary[] }>("/locations", {
          query: {
            q: params.q || undefined,
            businessId: params.businessId === "all" ? undefined : params.businessId,
            status: params.status === "all" ? undefined : params.status,
          },
        }).then((r) => r.items);
      }
      const q = params.q.toLowerCase();
      return delay(
        (demoLocations[orgId] ?? []).filter(
          (l) =>
            (params.businessId === "all" || l.businessId === params.businessId) &&
            (params.status === "all" || l.status === params.status) &&
            (!q || l.name.toLowerCase().includes(q) || (l.address ?? "").toLowerCase().includes(q)),
        ),
      );
    },
    placeholderData: keepPreviousData,
  });
}

export function useLocation(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["location", orgKey, id],
    queryFn: () => {
      if (!demo) return apiFetch<LocationSummary>(`/locations/${encodeURIComponent(id)}`);
      const l = demoLocations[orgId]?.find((x) => x.id === id);
      if (!l) throw new ApiError("not-implemented", "Location not found", 404, "NOT_FOUND");
      return delay({ ...l });
    },
  });
}

function toPayload(input: LocationInput) {
  return {
    businessId: input.businessId,
    name: input.name,
    address: input.address || null,
    latitude: input.latitude === "" ? null : Number(input.latitude),
    longitude: input.longitude === "" ? null : Number(input.longitude),
    timezone: input.timezone,
  };
}

export function useSaveLocation() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id?: string; input: LocationInput }) => {
      const payload = toPayload(input);
      if (!demo) {
        return apiFetch<LocationSummary>(
          id ? `/locations/${encodeURIComponent(id)}` : "/locations",
          {
            method: id ? "PATCH" : "POST",
            body: JSON.stringify(payload),
            headers: id ? undefined : { "Idempotency-Key": crypto.randomUUID() },
          },
        );
      }
      const list = demoLocations[orgId] ?? (demoLocations[orgId] = []);
      const business = demoBusinesses[orgId]?.find((b) => b.id === payload.businessId);
      if (!business) throw new Error("Business not found");
      if (id) {
        const l = list.find((x) => x.id === id);
        if (!l) throw new Error("Location not found");
        Object.assign(l, payload, { businessName: business.name });
        return delay({ ...l });
      }
      const created: LocationSummary = {
        id: `loc-${Date.now()}`,
        ...payload,
        businessName: business.name,
        status: "active",
        stats: { checkpoints: 0, staff: 0, verifiedVisits30d: null, qrScans30d: null },
        campaigns: [],
      };
      list.unshift(created);
      business.stats.locations += 1;
      return delay(created);
    },
    onSuccess: (l, v) => {
      qc.invalidateQueries({ queryKey: ["locations"] });
      qc.invalidateQueries({ queryKey: ["location"] });
      qc.invalidateQueries({ queryKey: ["businesses"] });
      qc.invalidateQueries({ queryKey: ["business"] });
      toast.success(v.id ? `${l.name} updated` : `${l.name} added`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the location", { description: e.message }),
  });
}

export function useSetLocationStatus() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: LocationStatus }) => {
      if (!demo) {
        return apiFetch<LocationSummary>(`/locations/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify({ status }),
        });
      }
      const l = demoLocations[orgId]?.find((x) => x.id === id);
      if (!l) throw new Error("Location not found");
      l.status = status;
      return delay({ ...l }, 200);
    },
    onSuccess: (l) => {
      qc.invalidateQueries({ queryKey: ["locations"] });
      qc.invalidateQueries({ queryKey: ["location"] });
      toast.success(
        l.status === "active" ? `${l.name} reactivated` : `${l.name} deactivated`,
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t update the location", { description: e.message }),
  });
}

/** Read-only view of the demo network for other demo stores (e.g. Smart QR). */
export function demoNetworkSnapshot(orgId: string) {
  return { businesses: demoBusinesses[orgId] ?? [], locations: demoLocations[orgId] ?? [] };
}
