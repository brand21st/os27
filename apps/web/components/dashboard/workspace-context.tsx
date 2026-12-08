"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DEMO_ORGS, DEMO_USER, type DemoOrg } from "@/lib/dashboard/demo";
import type { TeamRole } from "@/lib/dashboard/contracts";
import { ALL_MODULES, type NavViewer } from "@/lib/dashboard/modules";
import { PREF, useDemoMode, usePreference } from "@/lib/dashboard/preferences";
import { BUSINESS_SCOPED, roleAllows, rolesFor } from "@/lib/dashboard/role-views";

export interface Workspace {
  demo: boolean;
  setDemo: (on: boolean) => void;
  /** null until authentication (M3) ships. */
  user: { firstName: string; lastName: string; email: string } | null;
  orgs: DemoOrg[];
  org: DemoOrg | null;
  setOrgId: (id: string) => void;
  businessId: string;
  setBusinessId: (id: string) => void;
  viewer: NavViewer;
  /**
   * Demo "View as" role (§19). Null in live mode until sessions ship (M3); then it comes from
   * the member's role. Only shapes the interface: the API enforces every permission.
   */
  role: TeamRole | null;
  setRole: (role: TeamRole) => void;
}

const WorkspaceContext = createContext<Workspace | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [demo, setDemoRaw] = useDemoMode();
  const [orgId, setOrgIdRaw] = usePreference<string>(PREF.demoOrg, DEMO_ORGS[0].id);
  const [businessId, setBusinessId] = usePreference<string>(PREF.demoBusiness, "all");
  const [roleRaw, setRoleRaw] = usePreference<string>(PREF.demoRole, "org_owner");
  const qc = useQueryClient();

  const value = useMemo<Workspace>(() => {
    const base = demo ? (DEMO_ORGS.find((o) => o.id === orgId) ?? DEMO_ORGS[0]) : null;
    const allowed = base ? rolesFor(base.type) : [];
    const role: TeamRole | null = !base
      ? null
      : allowed.includes(roleRaw as TeamRole)
        ? (roleRaw as TeamRole)
        : "org_owner";
    // A merchant owner or staff member works inside one business: their selector shows only it.
    const scoped = !!base && !!role && BUSINESS_SCOPED.includes(role);
    const org = base && scoped ? { ...base, businesses: base.businesses.slice(1, 2) } : base;
    return {
      demo,
      setDemo: (on) => {
        setDemoRaw(on);
        qc.removeQueries();
      },
      user: demo ? DEMO_USER : null,
      orgs: demo ? DEMO_ORGS : [],
      org,
      setOrgId: (id) => {
        setOrgIdRaw(id);
        setBusinessId("all");
      },
      businessId: scoped ? org!.businesses[0].id : businessId,
      setBusinessId,
      viewer: demo
        ? {
            orgType: org!.type,
            permissions: ALL_MODULES.map((m) => m.permission),
            allow: (id) => roleAllows(role!, id),
          }
        : { orgType: "business", permissions: null },
      role,
      setRole: (r) => {
        setRoleRaw(r);
        setBusinessId("all");
      },
    };
  }, [demo, orgId, businessId, roleRaw, setDemoRaw, setOrgIdRaw, setBusinessId, setRoleRaw, qc]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): Workspace {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  return ctx;
}
