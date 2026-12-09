"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import type {
  DateRange,
  QrAnalytics,
  QrBulkInput,
  QrCodeDetail,
  QrCodeSummary,
  QrDesign,
  QrDestinationInput,
  QrInput,
  QrStatus,
  QrType,
} from "./contracts";
import { DEMO_CAMPAIGNS } from "./demo";
import {
  DEMO_QR_CODES,
  DEMO_SHORT_BASE,
  demoCode,
  demoDefaultDestination,
  demoQrAnalytics,
} from "./demo-qr";
import { demoNetworkSnapshot } from "./network-queries";

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

/* Per demo organisation, for this browser session only. */
const demoQr: Record<string, QrCodeSummary[]> = structuredClone(DEMO_QR_CODES);
/* Demo-only extras of the detail view, keyed by code id. */
const demoImages: Record<string, string | null> = {};
const demoAliases: Record<string, string[]> = {};

function demoDetail(c: QrCodeSummary): QrCodeDetail {
  return {
    ...c,
    designImage: demoImages[c.id] ?? null,
    previousShortUrls: (demoAliases[c.id] ?? []).map((code) => DEMO_SHORT_BASE + code),
  };
}

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

export interface QrListParams {
  q: string;
  type: QrType | "all";
  status: QrStatus | "all";
  locationId: string;
}

export function useQrCodes(params: QrListParams) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["qr-codes", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<{ items: QrCodeSummary[] }>("/qr-codes", {
          query: {
            q: params.q || undefined,
            type: params.type === "all" ? undefined : params.type,
            status: params.status === "all" ? undefined : params.status,
            locationId: params.locationId === "all" ? undefined : params.locationId,
          },
        }).then((r) => r.items);
      }
      const q = params.q.toLowerCase();
      return delay(
        (demoQr[orgId] ?? []).filter(
          (c) =>
            (params.type === "all" || c.type === params.type) &&
            (params.status === "all" || c.status === params.status) &&
            (params.locationId === "all" || c.location?.id === params.locationId) &&
            (!q ||
              c.label.toLowerCase().includes(q) ||
              c.code.toLowerCase().includes(q) ||
              (c.campaign?.name.toLowerCase().includes(q) ?? false)),
        ),
      );
    },
    placeholderData: keepPreviousData,
  });
}

export function useQrCode(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["qr-code", orgKey, id],
    queryFn: () => {
      if (!demo) return apiFetch<QrCodeDetail>(`/qr-codes/${encodeURIComponent(id)}`);
      const c = demoQr[orgId]?.find((x) => x.id === id);
      if (!c) throw new ApiError("not-implemented", "QR code not found", 404, "NOT_FOUND");
      return delay(demoDetail(c));
    },
  });
}

export function useQrAnalytics(id: string, range: DateRange) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["qr-analytics", orgKey, id, range],
    queryFn: () => {
      if (!demo) {
        return apiFetch<QrAnalytics>(`/qr-codes/${encodeURIComponent(id)}/analytics`, {
          query: { range },
        });
      }
      const c = demoQr[orgId]?.find((x) => x.id === id);
      if (!c) throw new ApiError("not-implemented", "QR code not found", 404, "NOT_FOUND");
      return delay(demoQrAnalytics(c, range));
    },
    placeholderData: keepPreviousData,
  });
}

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["qr-codes"] });
  qc.invalidateQueries({ queryKey: ["qr-code"] });
}

/* ---------- Demo creation ---------- */

function demoBuild(
  orgId: string,
  input: {
    type: QrType;
    label: string;
    campaignId?: string;
    businessId?: string;
    locationId?: string;
    checkpointName?: string | null;
    couponCode?: string | null;
    customUrl?: string | null;
    color: string;
    ecc: QrCodeSummary["style"]["ecc"];
  },
): QrCodeSummary {
  const net = demoNetworkSnapshot(orgId);
  const location = input.locationId ? net.locations.find((l) => l.id === input.locationId) : null;
  const businessId = location?.businessId ?? input.businessId;
  const business = businessId ? net.businesses.find((b) => b.id === businessId) : null;
  const campaign = input.campaignId ? DEMO_CAMPAIGNS.find((c) => c.id === input.campaignId) : null;
  const code = demoCode();
  return {
    id: `qr-${code.toLowerCase()}`,
    code,
    shortUrl: DEMO_SHORT_BASE + code,
    type: input.type,
    label: input.label,
    status: "active",
    createdAt: new Date().toISOString().slice(0, 10),
    campaign: campaign ? { id: campaign.id, name: campaign.name } : null,
    business: business ? { id: business.id, name: business.name } : null,
    location: location ? { id: location.id, name: location.name } : null,
    checkpointName: input.checkpointName || null,
    couponCode: input.couponCode || null,
    destination: input.customUrl
      ? { kind: "custom", url: input.customUrl }
      : {
          kind: "default",
          url: demoDefaultDestination(input.type, {
            campaignId: input.campaignId,
            businessId,
            locationId: input.locationId,
            code,
          }),
        },
    style: { color: input.color, ecc: input.ecc },
    design: null,
    hasDesignImage: false,
    // A new code has no history yet: zero is a measured fact here, not a placeholder.
    stats: {
      scans30d: 0,
      uniqueVisitors30d: 0,
      verifiedVisits30d: input.type === "location" || input.type === "checkpoint" ? 0 : null,
    },
  };
}

function toPayload(input: QrInput) {
  const uses = {
    campaign: ["campaign", "checkpoint", "coupon"].includes(input.type),
    business: input.type === "business",
    location: input.type === "location" || input.type === "checkpoint",
  };
  return {
    type: input.type,
    label: input.label,
    campaignId: uses.campaign ? input.campaignId : undefined,
    businessId: uses.business ? input.businessId : undefined,
    locationId: uses.location ? input.locationId : undefined,
    checkpointName: input.type === "checkpoint" ? input.checkpointName : null,
    couponCode: input.type === "coupon" ? input.couponCode : null,
    destination:
      input.destination.kind === "custom"
        ? { kind: "custom" as const, url: input.destination.customUrl }
        : { kind: "default" as const },
    style: { color: input.color, ecc: input.ecc },
  };
}

export function useCreateQr() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: QrInput) => {
      const payload = toPayload(input);
      if (!demo) {
        return apiFetch<QrCodeSummary>("/qr-codes", {
          method: "POST",
          body: JSON.stringify(payload),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const created = demoBuild(orgId, {
        ...payload,
        customUrl: payload.destination.kind === "custom" ? payload.destination.url : null,
        color: input.color,
        ecc: input.ecc,
      });
      (demoQr[orgId] ??= []).unshift(created);
      return delay(created);
    },
    onSuccess: (c) => {
      invalidate(qc);
      toast.success(`${c.label} created`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t create the QR code", { description: e.message }),
  });
}

export function useBulkCreateQr() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: QrBulkInput) => {
      if (!demo) {
        return apiFetch<{ items: QrCodeSummary[] }>("/qr-codes/bulk", {
          method: "POST",
          body: JSON.stringify(input),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        }).then((r) => r.items);
      }
      const net = demoNetworkSnapshot(orgId);
      const created: QrCodeSummary[] = [];
      for (const locationId of input.locationIds) {
        const loc = net.locations.find((l) => l.id === locationId);
        const count = input.type === "checkpoint" ? input.perLocation : 1;
        for (let i = 1; i <= count; i++) {
          created.push(
            demoBuild(orgId, {
              type: input.type,
              label:
                input.type === "checkpoint"
                  ? `${loc?.name ?? "Location"} — checkpoint ${i}`
                  : (loc?.name ?? "Location"),
              campaignId: input.type === "checkpoint" ? input.campaignId : undefined,
              locationId,
              checkpointName: input.type === "checkpoint" ? `Checkpoint ${i}` : null,
              color: input.color,
              ecc: input.ecc,
            }),
          );
        }
      }
      (demoQr[orgId] ??= []).unshift(...created);
      return delay(created, 500);
    },
    onSuccess: (items) => {
      invalidate(qc);
      toast.success(`${items.length} QR codes created`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t create the QR codes", { description: e.message }),
  });
}

export function useUpdateQrDestination() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: QrDestinationInput }) => {
      const destination =
        input.kind === "custom" ? { kind: "custom", url: input.customUrl } : { kind: "default" };
      if (!demo) {
        return apiFetch<QrCodeSummary>(`/qr-codes/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify({ destination }),
        });
      }
      const c = demoQr[orgId]?.find((x) => x.id === id);
      if (!c) throw new Error("QR code not found");
      c.destination =
        input.kind === "custom"
          ? { kind: "custom", url: input.customUrl }
          : {
              kind: "default",
              url: demoDefaultDestination(c.type, {
                campaignId: c.campaign?.id,
                businessId: c.business?.id,
                locationId: c.location?.id,
                code: c.code,
              }),
            };
      return delay({ ...c });
    },
    onSuccess: (c) => {
      invalidate(qc);
      toast.success(`Destination updated for ${c.label}`, {
        description: demo
          ? DEMO_NOTE.description
          : "Printed copies of this code now open the new destination.",
      });
    },
    onError: (e) => toast.error("Couldn’t update the destination", { description: e.message }),
  });
}

export function useSetQrStatus() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: QrStatus }) => {
      if (!demo) {
        return apiFetch<QrCodeSummary>(`/qr-codes/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify({ status }),
        });
      }
      const c = demoQr[orgId]?.find((x) => x.id === id);
      if (!c) throw new Error("QR code not found");
      c.status = status;
      return delay({ ...c }, 200);
    },
    onSuccess: (c) => {
      invalidate(qc);
      toast.success(
        c.status === "active" ? `${c.label} enabled` : `${c.label} disabled`,
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t update the QR code", { description: e.message }),
  });
}

export interface QrUpdate {
  label?: string;
  /** New short link (custom code). The old one keeps working. */
  code?: string;
  ecc?: QrCodeSummary["style"]["ecc"];
  design?: QrDesign | null;
  designImage?: string | null;
}

/** Rename, change the short link, or save a studio design. */
export function useUpdateQr(options: { successMessage?: (c: QrCodeSummary) => string } = {}) {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, update }: { id: string; update: QrUpdate }) => {
      if (!demo) {
        return apiFetch<QrCodeSummary>(`/qr-codes/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify(update),
        });
      }
      const all = Object.values(demoQr).flat();
      const c = demoQr[orgId]?.find((x) => x.id === id);
      if (!c) throw new Error("QR code not found");
      if (update.code !== undefined && update.code !== c.code) {
        const taken =
          all.some((x) => x.id !== id && x.code === update.code) ||
          Object.entries(demoAliases).some(([k, v]) => k !== id && v.includes(update.code!));
        if (taken)
          throw new ApiError(
            "not-implemented",
            `The short link ${update.code} is already taken. Try another one.`,
            409,
            "SHORT_LINK_TAKEN",
          );
        const aliases = (demoAliases[id] ??= []).filter((a) => a !== update.code);
        if (!aliases.includes(c.code)) aliases.push(c.code);
        demoAliases[id] = aliases;
        c.code = update.code;
        c.shortUrl = DEMO_SHORT_BASE + update.code;
      }
      if (update.label !== undefined) c.label = update.label;
      if (update.ecc !== undefined) c.style = { ...c.style, ecc: update.ecc };
      if (update.design !== undefined) c.design = update.design;
      if (update.designImage !== undefined) {
        demoImages[id] = update.designImage;
        c.hasDesignImage = update.designImage !== null;
      }
      return delay({ ...c });
    },
    onSuccess: (c) => {
      invalidate(qc);
      toast.success(
        options.successMessage?.(c) ?? `${c.label} saved`,
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t save the QR code", { description: e.message }),
  });
}

/** Read-only view of the demo QR codes, for other demo stores (e.g. campaign links). */
export function demoQrSnapshot(orgId: string): readonly QrCodeSummary[] {
  return demoQr[orgId] ?? [];
}
