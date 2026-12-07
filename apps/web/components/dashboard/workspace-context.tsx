"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DEMO_ORGS, DEMO_USER, type DemoOrg } from "@/lib/dashboard/demo";
import { ALL_MODULES, type NavViewer } from "@/lib/dashboard/modules";
import { PREF, useDemoMode, usePreference } from "@/lib/dashboard/preferences";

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
}

const WorkspaceContext = createContext<Workspace | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [demo, setDemoRaw] = useDemoMode();
  const [orgId, setOrgIdRaw] = usePreference<string>(PREF.demoOrg, DEMO_ORGS[0].id);
  const [businessId, setBusinessId] = usePreference<string>(PREF.demoBusiness, "all");
  const qc = useQueryClient();

  const value = useMemo<Workspace>(() => {
    const org = demo ? (DEMO_ORGS.find((o) => o.id === orgId) ?? DEMO_ORGS[0]) : null;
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
      businessId,
      setBusinessId,
      viewer: demo
        ? { orgType: org!.type, permissions: ALL_MODULES.map((m) => m.permission) }
        : { orgType: "business", permissions: null },
    };
  }, [demo, orgId, businessId, setDemoRaw, setOrgIdRaw, setBusinessId, qc]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): Workspace {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  return ctx;
}
