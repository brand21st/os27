"use client";

import Link from "next/link";
import { Suspense } from "react";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  ChevronsUpDown,
  Check,
  Building,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { findModuleByPath, visibleGroups, type DashboardModule } from "@/lib/dashboard/modules";
import { DemoBadge } from "./states";
import { useWorkspace } from "./workspace-context";

export function Logo({ collapsed }: { collapsed?: boolean }) {
  return (
    <Link
      href="/dashboard"
      className="flex items-center gap-2 font-semibold tracking-tight"
      aria-label={collapsed ? "Engage OS home" : undefined}
    >
      <span
        aria-hidden
        className="grid size-6 place-items-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground"
      >
        E
      </span>
      {!collapsed && <span className="text-sm">Engage OS</span>}
    </Link>
  );
}

function OrgSwitcher({ collapsed }: { collapsed: boolean }) {
  const { org, orgs, setOrgId, demo } = useWorkspace();
  const name = org?.name ?? "No organisation";
  const trigger = (
    <DropdownMenuTrigger
      className={cn(
        "flex w-full items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
        collapsed && "justify-center px-0",
      )}
      aria-label="Switch organisation"
    >
      <span className="grid size-5 shrink-0 place-items-center rounded bg-muted text-[10px] font-semibold uppercase">
        {org ? org.name[0] : <Building className="size-3" />}
      </span>
      {!collapsed && (
        <>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {org
                ? `${org.type[0].toUpperCase()}${org.type.slice(1)} workspace`
                : demo
                  ? "Demo workspace"
                  : "Not signed in"}
            </span>
          </span>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
        </>
      )}
    </DropdownMenuTrigger>
  );
  return (
    <DropdownMenu>
      {trigger}
      <DropdownMenuContent className="w-64" align="start">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between">
            Organisations {demo && <DemoBadge />}
          </DropdownMenuLabel>
          {orgs.length === 0 ? (
            <p className="px-2 py-2 text-xs text-muted-foreground">
              Sign in to see your organisations, or turn on demo mode from the profile menu to
              explore.
            </p>
          ) : (
            orgs.map((o) => (
              <DropdownMenuItem key={o.id} onClick={() => setOrgId(o.id)}>
                <span className="grid size-5 place-items-center rounded bg-muted text-[10px] font-semibold">
                  {o.name[0]}
                </span>
                <span className="flex-1 truncate">{o.name}</span>
                <span className="text-xs text-muted-foreground capitalize">{o.type}</span>
                {o.id === org?.id && <Check className="size-3.5" />}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={demo} render={<Link href="/dashboard/new-organization" />}>
          Create organisation
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NavItem({
  mod,
  active,
  collapsed,
  onNavigate,
}: {
  mod: DashboardModule;
  active: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = mod.icon;
  const link = (
    <Link
      href={mod.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      // Collapsed items show only an icon; the tooltip isn't an accessible name.
      aria-label={
        collapsed ? `${mod.label}${mod.status === "planned" ? " (coming soon)" : ""}` : undefined
      }
      className={cn(
        "group/nav flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
        active && "bg-muted font-medium text-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      <Icon className={cn("size-4 shrink-0", active && "text-primary")} />
      {!collapsed && (
        <>
          <span className="flex-1 truncate">{mod.label}</span>
          {mod.status === "planned" && (
            <span className="rounded border px-1 text-[10px] leading-4 text-muted-foreground">
              Soon
            </span>
          )}
        </>
      )}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger render={link} />
      <TooltipContent side="right">
        {mod.label}
        {mod.status === "planned" ? " · Soon" : ""}
      </TooltipContent>
    </Tooltip>
  );
}

interface SidebarNavProps {
  collapsed: boolean;
  onNavigate?: () => void;
}

/**
 * The active item depends on the URL, which isn't known while a dynamic route prerenders.
 * The Suspense fallback renders the same nav with no active item, then the real one streams in.
 */
export function SidebarNav(props: SidebarNavProps) {
  return (
    <Suspense fallback={<NavList {...props} activeId={undefined} />}>
      <SidebarNavWithPath {...props} />
    </Suspense>
  );
}

function SidebarNavWithPath(props: SidebarNavProps) {
  const pathname = usePathname();
  return <NavList {...props} activeId={findModuleByPath(pathname)?.id} />;
}

function NavList({
  collapsed,
  onNavigate,
  activeId,
}: SidebarNavProps & { activeId: string | undefined }) {
  const { viewer } = useWorkspace();
  const groups = visibleGroups(viewer);

  return (
    <nav aria-label="Dashboard" className="flex flex-col gap-3">
      {groups.map((g) =>
        collapsed ? (
          <div
            key={g.id}
            className="flex flex-col gap-0.5 border-t pt-3 first:border-t-0 first:pt-0"
          >
            {g.modules.map((mod) => (
              <NavItem key={mod.id} mod={mod} active={mod.id === activeId} collapsed />
            ))}
          </div>
        ) : (
          <Collapsible key={g.id} defaultOpen>
            <CollapsibleTrigger className="group/trigger flex w-full items-center justify-between rounded px-2 py-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
              {g.label}
              <ChevronDown className="size-3 transition-transform group-data-[panel-open]/trigger:rotate-0 group-not-data-[panel-open]/trigger:-rotate-90" />
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-0.5 flex flex-col gap-0.5">
              {g.modules.map((mod) => (
                <NavItem
                  key={mod.id}
                  mod={mod}
                  active={mod.id === activeId}
                  collapsed={false}
                  onNavigate={onNavigate}
                />
              ))}
            </CollapsibleContent>
          </Collapsible>
        ),
      )}
    </nav>
  );
}

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-card/60 transition-[width] duration-200 lg:flex",
        collapsed ? "w-14" : "w-60",
      )}
    >
      <div className={cn("flex h-12 items-center px-3", collapsed && "justify-center px-0")}>
        <Logo collapsed={collapsed} />
      </div>
      <div className={cn("px-3 pb-3", collapsed && "px-2")}>
        <OrgSwitcher collapsed={collapsed} />
      </div>
      <div className={cn("min-h-0 flex-1 overflow-y-auto px-3 pb-3", collapsed && "px-2")}>
        <SidebarNav collapsed={collapsed} />
      </div>
      <div className={cn("border-t p-2", collapsed && "flex justify-center")}>
        <button
          type="button"
          onClick={onToggle}
          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar (Ctrl/⌘ B)" : "Collapse sidebar (Ctrl/⌘ B)"}
        >
          {collapsed ? (
            <PanelLeftOpen className="mx-auto size-4" />
          ) : (
            <PanelLeftClose className="size-4" />
          )}
          {!collapsed && <span>Collapse</span>}
        </button>
      </div>
    </aside>
  );
}

export { OrgSwitcher };
