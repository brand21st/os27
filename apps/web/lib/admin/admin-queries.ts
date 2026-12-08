"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "@/lib/dashboard/api";
import type {
  ApiMonitoring,
  PlatformBilling,
  PlatformOrg,
  PlatformOrgFilters,
  PlatformUsage,
  SecurityEvent,
  SecurityFilters,
  SystemHealth,
} from "./contracts";
import {
  demoApiMonitoring,
  demoPlatformBilling,
  demoPlatformOrg,
  demoPlatformOrgs,
  demoPlatformUsage,
  demoSecurityEvents,
  demoSystemHealth,
  reactivateDemoOrg,
  suspendDemoOrg,
} from "./demo-admin";

/*
 * Proposed API (Later). Every route needs a platform admin session; the API checks the
 * `platform_admins` table on each request, requires recent two-step verification for writes,
 * and records each admin action in the security log.
 *   GET  /admin/usage?days            GET  /admin/organizations?q&status&plan&type&flagged
 *   GET  /admin/health                GET  /admin/organizations/:id
 *   GET  /admin/api-monitoring?window POST /admin/organizations/:id/suspend { reason }
 *   GET  /admin/billing               POST /admin/organizations/:id/reactivate
 *   GET  /admin/security-events?q&severity&kind&orgId
 */

const delay = <T>(v: T, ms = 250) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const demoCall = <T>(fn: () => T, ms?: number) =>
  new Promise<T>((r) => r(fn())).then((v) => delay(v, ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const enc = encodeURIComponent;

function useMode() {
  const { demo } = useWorkspace();
  return { demo, key: demo ? "demo" : "live" };
}

export function usePlatformUsage(days: 7 | 30 | 90) {
  const { demo, key } = useMode();
  return useQuery({
    queryKey: ["admin-usage", key, days],
    queryFn: () =>
      demo
        ? demoCall(() => demoPlatformUsage(days))
        : apiFetch<PlatformUsage>("/admin/usage", { query: { days } }),
    placeholderData: keepPreviousData,
  });
}

export function usePlatformOrgs(f: PlatformOrgFilters) {
  const { demo, key } = useMode();
  return useQuery({
    queryKey: ["admin-orgs", key, f],
    queryFn: () =>
      demo
        ? demoCall(() => demoPlatformOrgs(f), 150)
        : apiFetch<{ items: PlatformOrg[] }>("/admin/organizations", {
            query: {
              q: f.q,
              status: f.status === "all" ? undefined : f.status,
              plan: f.plan === "all" ? undefined : f.plan,
              type: f.type === "all" ? undefined : f.type,
              flagged: f.flagged ? "true" : undefined,
            },
          }).then((r) => r.items),
    placeholderData: keepPreviousData,
  });
}

export function usePlatformOrg(id: string) {
  const { demo, key } = useMode();
  return useQuery({
    queryKey: ["admin-org", key, id],
    queryFn: () =>
      demo
        ? demoCall(() => demoPlatformOrg(id))
        : apiFetch<PlatformOrg>(`/admin/organizations/${enc(id)}`),
  });
}

export function useSystemHealth() {
  const { demo, key } = useMode();
  return useQuery({
    queryKey: ["admin-health", key],
    queryFn: () =>
      demo ? demoCall(() => demoSystemHealth()) : apiFetch<SystemHealth>("/admin/health"),
    refetchInterval: demo ? false : 30_000,
  });
}

export function useApiMonitoring(window: "24h" | "7d") {
  const { demo, key } = useMode();
  return useQuery({
    queryKey: ["admin-api", key, window],
    queryFn: () =>
      demo
        ? demoCall(() => demoApiMonitoring(window))
        : apiFetch<ApiMonitoring>("/admin/api-monitoring", { query: { window } }),
    placeholderData: keepPreviousData,
  });
}

export function usePlatformBilling() {
  const { demo, key } = useMode();
  return useQuery({
    queryKey: ["admin-billing", key],
    queryFn: () =>
      demo ? demoCall(() => demoPlatformBilling()) : apiFetch<PlatformBilling>("/admin/billing"),
  });
}

export function useSecurityEvents(f: SecurityFilters) {
  const { demo, key } = useMode();
  return useQuery({
    queryKey: ["admin-security", key, f],
    queryFn: () =>
      demo
        ? demoCall(() => demoSecurityEvents(f), 150)
        : apiFetch<{ items: SecurityEvent[] }>("/admin/security-events", {
            query: {
              q: f.q,
              severity: f.severity === "all" ? undefined : f.severity,
              kind: f.kind === "all" ? undefined : f.kind,
              orgId: f.orgId,
            },
          }).then((r) => r.items),
    placeholderData: keepPreviousData,
  });
}

function useInvalidateOrgs() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["admin-orgs", "admin-org", "admin-security", "admin-usage", "admin-billing"])
      qc.invalidateQueries({ queryKey: [k] });
  };
}

export function useSuspendOrg() {
  const { demo } = useMode();
  const invalidate = useInvalidateOrgs();
  return useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      demo
        ? demoCall(() => suspendDemoOrg(v.id, v.reason))
        : apiFetch<PlatformOrg>(`/admin/organizations/${enc(v.id)}/suspend`, {
            method: "POST",
            body: JSON.stringify({ reason: v.reason }),
          }),
    onSuccess: (o) => {
      invalidate();
      toast.success(`${o.name} suspended`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t suspend it", { description: e.message }),
  });
}

export function useReactivateOrg() {
  const { demo } = useMode();
  const invalidate = useInvalidateOrgs();
  return useMutation({
    mutationFn: (id: string) =>
      demo
        ? demoCall(() => reactivateDemoOrg(id))
        : apiFetch<PlatformOrg>(`/admin/organizations/${enc(id)}/reactivate`, { method: "POST" }),
    onSuccess: (o) => {
      invalidate();
      toast.success(`${o.name} reactivated`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t reactivate it", { description: e.message }),
  });
}
