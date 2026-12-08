"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  AuditEntry,
  OrganizationProfileParsed,
  OrganizationSettings,
  SecuritySettingsInput,
} from "./contracts";
import { demoAuditLog, demoSettings, saveDemoProfile, saveDemoSecurity } from "./demo-settings";

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

export function useOrgSettings() {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["org-settings", orgKey],
    queryFn: () =>
      demo ? delay(demoSettings(orgId)) : apiFetch<OrganizationSettings>("/organizations/current"),
  });
}

/** Newest first. The API pages this; the demo log is short enough to send whole. */
export function useAuditLog() {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["audit-log", orgKey],
    queryFn: () =>
      demo
        ? delay(demoAuditLog(orgId), 350)
        : apiFetch<{ items: AuditEntry[] }>("/audit-logs").then((r) => r.items),
  });
}

function useSettingsMutation<V>(
  run: (v: V, orgId: string) => OrganizationSettings,
  path: string,
  success: string,
) {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: V) =>
      demo
        ? delay(run(v, orgId))
        : apiFetch<OrganizationSettings>(path, { method: "PATCH", body: JSON.stringify(v) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org-settings"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
      toast.success(success, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the settings", { description: e.message }),
  });
}

export function useSaveOrgProfile() {
  return useSettingsMutation(
    (v: OrganizationProfileParsed, orgId) => saveDemoProfile(orgId, v),
    "/organizations/current",
    "Organisation details saved",
  );
}

export function useSaveSecurity() {
  return useSettingsMutation(
    (v: SecuritySettingsInput, orgId) => saveDemoSecurity(orgId, v.allowedEmailDomains),
    "/organizations/current/security",
    "Security settings saved",
  );
}
