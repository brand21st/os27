"use client";

import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth/auth-context";
import { apiFetch, setApiOrganization } from "@/lib/dashboard/api";
import type { TeamRole } from "@/lib/dashboard/contracts";
import { DEMO_ORGS, DEMO_USER, type DemoOrg } from "@/lib/dashboard/demo";
import { ALL_MODULES, type NavViewer, type OrgType } from "@/lib/dashboard/modules";
import { PREF, useDemoMode, usePreference } from "@/lib/dashboard/preferences";
import { BUSINESS_SCOPED, roleAllows, rolesFor } from "@/lib/dashboard/role-views";

export interface Workspace {
  demo: boolean;
  setDemo: (on: boolean) => void;
  /** Live: the signed-in user; null while signed out. */
  user: { firstName: string; lastName: string; email: string } | null;
  orgs: DemoOrg[];
  org: DemoOrg | null;
  setOrgId: (id: string) => void;
  businessId: string;
  setBusinessId: (id: string) => void;
  viewer: NavViewer;
  /** Live only: the caller's permissions in `org` (empty in demo mode). */
  permissions: ReadonlySet<string>;
  /** Live only: still loading the session, organizations or permissions. */
  loading: boolean;
  /**
   * Demo "View as" role (§19). Null in live mode, where the API's permissions apply. Only
   * shapes the interface: the API enforces every permission.
   */
  role: TeamRole | null;
  setRole: (role: TeamRole) => void;
}

interface OrgListItem {
  id: string;
  slug: string;
  name: string;
  role: string | null;
}
interface CurrentOrg extends OrgListItem {
  permissions: string[];
  businessRoles: { businessId: string; role: string }[];
}

const WorkspaceContext = createContext<Workspace | null>(null);
const NO_PERMISSIONS: ReadonlySet<string> = new Set();

function splitName(name: string | null, email: string) {
  const parts = (name ?? email.split("@")[0]!).trim().split(/\s+/);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [demo, setDemoRaw] = useDemoMode();
  const [demoOrgId, setDemoOrgId] = usePreference<string>(PREF.demoOrg, DEMO_ORGS[0].id);
  const [liveOrgId, setLiveOrgId] = usePreference<string>(PREF.liveOrg, "");
  const [businessId, setBusinessId] = usePreference<string>(PREF.demoBusiness, "all");
  const [roleRaw, setRoleRaw] = usePreference<string>(PREF.demoRole, "org_owner");
  const auth = useAuth();
  const qc = useQueryClient();
  const live = !demo && auth.status === "signed-in";

  const orgList = useQuery({
    queryKey: ["workspace", "orgs", auth.user?.id],
    enabled: live,
    queryFn: () => apiFetch<{ items: OrgListItem[] }>("/organizations", { org: null }),
    staleTime: 60_000,
  });
  const liveOrgs = useMemo(() => orgList.data?.items ?? [], [orgList.data]);
  const selected = liveOrgs.find((o) => o.id === liveOrgId) ?? liveOrgs[0] ?? null;

  // Every dashboard request carries this organization (X-Organization-Id).
  const selectedId = live && selected ? selected.id : null;
  setApiOrganization(selectedId);
  useEffect(() => () => setApiOrganization(null), []);

  const current = useQuery({
    queryKey: ["workspace", "current", selectedId],
    enabled: !!selectedId,
    queryFn: () => apiFetch<CurrentOrg>("/organizations/current", { org: selectedId }),
    staleTime: 60_000,
  });
  const businesses = useQuery({
    queryKey: ["workspace", "businesses", selectedId],
    enabled: !!selectedId,
    queryFn: () =>
      apiFetch<{ items: { id: string; name: string }[] }>("/businesses", {
        org: selectedId,
        query: { pageSize: 100 },
      }),
    staleTime: 60_000,
  });

  const value = useMemo<Workspace>(() => {
    const setDemo = (on: boolean) => {
      setDemoRaw(on);
      qc.removeQueries();
    };
    const setRole = (r: TeamRole) => {
      setRoleRaw(r);
      setBusinessId("all");
    };
    if (demo) {
      const base = DEMO_ORGS.find((o) => o.id === demoOrgId) ?? DEMO_ORGS[0];
      const role: TeamRole = rolesFor(base.type).includes(roleRaw as TeamRole)
        ? (roleRaw as TeamRole)
        : "org_owner";
      // A merchant owner or staff member works inside one business: their selector shows only it.
      const scoped = BUSINESS_SCOPED.includes(role);
      const org = scoped ? { ...base, businesses: base.businesses.slice(1, 2) } : base;
      return {
        demo,
        setDemo,
        user: DEMO_USER,
        orgs: DEMO_ORGS,
        org,
        setOrgId: (id) => {
          setDemoOrgId(id);
          setBusinessId("all");
        },
        businessId: scoped ? org.businesses[0]!.id : businessId,
        setBusinessId,
        viewer: {
          orgType: org.type,
          permissions: ALL_MODULES.map((m) => m.permission),
          allow: (id) => roleAllows(role, id),
        },
        permissions: NO_PERMISSIONS,
        loading: false,
        role,
        setRole,
      };
    }

    const businessList = [
      { id: "all", name: "All businesses" },
      ...(businesses.data?.items ?? []).map((b) => ({ id: b.id, name: b.name })),
    ];
    // The API doesn't model organization types yet: several businesses reads as a festival
    // (or network), a single business as a business.
    const orgType: OrgType = businessList.length > 2 ? "festival" : "business";
    const toOrg = (o: OrgListItem): DemoOrg =>
      o.id === selected?.id
        ? { id: o.id, name: o.name, type: orgType, businesses: businessList }
        : { id: o.id, name: o.name, type: "business", businesses: [businessList[0]!] };

    return {
      demo,
      setDemo,
      user: auth.user
        ? { ...splitName(auth.user.name, auth.user.email), email: auth.user.email }
        : null,
      orgs: liveOrgs.map(toOrg),
      org: selected ? toOrg(selected) : null,
      setOrgId: (id) => {
        setLiveOrgId(id);
        setBusinessId("all");
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "workspace" });
      },
      businessId,
      setBusinessId,
      // Every module is listed; each page shows what the API allows (it enforces permissions).
      viewer: { orgType, permissions: null },
      permissions: new Set(current.data?.permissions ?? []),
      loading:
        auth.status === "loading" ||
        (live && (orgList.isPending || (!!selected && current.isPending))),
      role: null,
      setRole,
    };
  }, [
    demo,
    demoOrgId,
    businessId,
    roleRaw,
    setRoleRaw,
    setDemoRaw,
    setDemoOrgId,
    setLiveOrgId,
    setBusinessId,
    qc,
    auth.user,
    auth.status,
    live,
    liveOrgs,
    selected,
    current.data,
    current.isPending,
    orgList.isPending,
    businesses.data,
  ]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): Workspace {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  return ctx;
}
