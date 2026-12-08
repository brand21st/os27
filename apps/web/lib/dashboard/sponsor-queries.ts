"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  Sponsor,
  SponsorInput,
  SponsorInputParsed,
  SponsorPackage,
  SponsorPackageInputParsed,
  SponsorReport,
} from "./contracts";
import {
  deleteDemoPackage,
  deleteDemoSponsor,
  demoSponsor,
  demoSponsorPackages,
  demoSponsorReport,
  demoSponsors,
  saveDemoPackage,
  saveDemoSponsor,
} from "./demo-sponsors";

/*
 * Proposed API (M6):
 *   GET /sponsors   POST /sponsors   GET|PATCH /sponsors/:id   DELETE /sponsors/:id (prospects)
 *   GET /sponsors/:id/report   (aggregate only; counts under the privacy threshold are withheld)
 *   GET /sponsor-packages   POST /sponsor-packages   PATCH|DELETE /sponsor-packages/:id
 * People with the Sponsor role can read their own sponsor's report and nothing customer-level.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const demoCall = <T>(fn: () => T) => new Promise<T>((r) => r(fn())).then((v) => delay(v));

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgId: org?.id ?? "", orgKey: demo ? (org?.id ?? "demo") : "live" };
}

const path = (id: string) => `/sponsors/${encodeURIComponent(id)}`;

export function sponsorToInput(s: Sponsor | null): SponsorInput {
  return {
    name: s?.name ?? "",
    website: s?.website ?? "",
    contactName: s?.contact.name ?? "",
    contactEmail: s?.contact.email ?? "",
    contactPhone: s?.contact.phone ?? "",
    status: s?.status ?? "prospect",
    packageId: s?.package?.id ?? "",
    contractValue: s?.contractValue === null || !s ? "" : String(s.contractValue),
    startsAt: s?.startsAt ?? "",
    endsAt: s?.endsAt ?? "",
    placements: s?.placements.map((p) => ({ id: p.id, kind: p.kind, label: p.label })) ?? [],
    contributions:
      s?.contributions.map((c) => ({
        id: c.id,
        campaignId: c.campaign.id,
        kind: c.kind,
        amount: c.amount,
        note: c.note,
      })) ?? [],
    notes: s?.notes ?? "",
  };
}

/* ---------- Queries ---------- */

export function useSponsors() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["sponsors", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoSponsors(orgId))
        : apiFetch<{ items: Sponsor[] }>("/sponsors").then((r) => r.items),
  });
}

/** null when it doesn't exist or belongs to another organisation. */
export function useSponsor(id: string) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["sponsor", orgKey, id],
    enabled: !!id,
    queryFn: () => (demo ? demoCall(() => demoSponsor(orgId, id)) : apiFetch<Sponsor>(path(id))),
  });
}

export function useSponsorReport(id: string, enabled: boolean) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["sponsor-report", orgKey, id],
    enabled,
    queryFn: () =>
      demo
        ? demoCall(() => demoSponsorReport(orgId, id))
        : apiFetch<SponsorReport>(`${path(id)}/report`),
  });
}

export function useSponsorPackages() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["sponsor-packages", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoSponsorPackages(orgId))
        : apiFetch<{ items: SponsorPackage[] }>("/sponsor-packages").then((r) => r.items),
  });
}

/* ---------- Mutations ---------- */

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["sponsors", "sponsor", "sponsor-report", "sponsor-packages", "audit-log"])
      qc.invalidateQueries({ queryKey: [k] });
  };
}

export function useSaveSponsor() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: SponsorInputParsed }) =>
      demo
        ? demoCall(() => saveDemoSponsor(orgId, input, id))
        : apiFetch<Sponsor>(id ? path(id) : "/sponsors", {
            method: id ? "PATCH" : "POST",
            body: JSON.stringify(input),
          }),
    onSuccess: (s, v) => {
      invalidate();
      toast.success(v.id ? `${s.name} saved` : `${s.name} added`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the sponsor", { description: e.message }),
  });
}

export function useDeleteSponsor() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) =>
      demo
        ? demoCall(() => deleteDemoSponsor(orgId, id))
        : apiFetch<{ id: string; name: string }>(path(id), { method: "DELETE" }),
    onSuccess: (r) => {
      invalidate();
      toast.success(`${r.name} deleted`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t delete it", { description: e.message }),
  });
}

export function useSavePackage() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: SponsorPackageInputParsed }) =>
      demo
        ? demoCall(() => saveDemoPackage(orgId, input, id))
        : apiFetch<SponsorPackage>(
            id ? `/sponsor-packages/${encodeURIComponent(id)}` : "/sponsor-packages",
            { method: id ? "PATCH" : "POST", body: JSON.stringify(input) },
          ),
    onSuccess: (p, v) => {
      invalidate();
      toast.success(v.id ? `${p.name} saved` : `${p.name} created`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the package", { description: e.message }),
  });
}

export function useDeletePackage() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) =>
      demo
        ? demoCall(() => deleteDemoPackage(orgId, id))
        : apiFetch<{ id: string; name: string }>(`/sponsor-packages/${encodeURIComponent(id)}`, {
            method: "DELETE",
          }),
    onSuccess: (r) => {
      invalidate();
      toast.success(`${r.name} deleted`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t delete the package", { description: e.message }),
  });
}
