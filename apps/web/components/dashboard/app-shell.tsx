"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { FlaskConical, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { TeamRole } from "@/lib/dashboard/contracts";
import { findModuleByPath } from "@/lib/dashboard/modules";
import { PREF, usePreference } from "@/lib/dashboard/preferences";
import { ROLE_EXPERIENCE, ROLE_HOME, roleAllows, rolesFor } from "@/lib/dashboard/role-views";
import { roleLabel } from "@/lib/dashboard/team-roles";
import { Pick } from "./automations/shared";
import { StatePanel } from "./states";
import { CommandPalette } from "./command-palette";
import { WorkspaceGate } from "./workspace-gate";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { useWorkspace } from "./workspace-context";

const SHORTCUTS = [
  ["Ctrl / ⌘ K", "Search and command palette"],
  ["Ctrl / ⌘ B", "Collapse or expand the sidebar"],
  ["?", "Show keyboard shortcuts"],
];

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
}

function DemoBanner() {
  const { demo, setDemo, org, role, setRole } = useWorkspace();
  const router = useRouter();
  if (!demo) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-800 dark:text-amber-200"
    >
      <span className="flex items-center gap-2">
        <FlaskConical className="size-3.5 shrink-0" />
        <span>
          <strong>Demo mode.</strong> Figures, organisations and customers are illustrative. Nothing
          you do is saved.
        </span>
      </span>
      {org && role && (
        <span className="flex items-center gap-1.5">
          <label htmlFor="view-as">View as</label>
          <Pick
            id="view-as"
            value={role}
            onChange={(r: TeamRole) => {
              setRole(r);
              router.push(ROLE_HOME[r]);
            }}
            items={rolesFor(org.type).map((r) => ({ value: r, label: ROLE_EXPERIENCE[r] }))}
            className="h-6 w-auto min-w-44 border-amber-500/40 bg-transparent py-0 text-xs"
          />
        </span>
      )}
      <button
        type="button"
        onClick={() => setDemo(false)}
        className="font-medium underline underline-offset-2"
      >
        Exit demo
      </button>
    </div>
  );
}

/**
 * Shows what a role would get on a page outside its job. Presentation only: in live mode the
 * API answers 403 for these requests regardless of what the browser renders.
 */
function RoleGate({ children }: { children: ReactNode }) {
  const { demo, role } = useWorkspace();
  const pathname = usePathname();
  const router = useRouter();
  const mod = findModuleByPath(pathname);
  const blocked = demo && !!role && !!mod && !roleAllows(role, mod.id);
  const home = role ? ROLE_HOME[role] : "/dashboard";
  const toHome = blocked && mod?.id === "overview" && home !== "/dashboard";

  useEffect(() => {
    if (toHome) router.replace(home);
  }, [toHome, home, router]);

  if (!blocked || toHome) return toHome ? null : <>{children}</>;
  return (
    <StatePanel
      icon={<Lock />}
      title="You don't have access to this"
      heading="h1"
      className="py-16"
      actions={
        <Button size="sm" variant="outline" nativeButton={false} render={<Link href={home} />}>
          Go to your dashboard
        </Button>
      }
    >
      A {roleLabel(role!).toLowerCase()} can’t open {mod!.label}. With a real account the server
      refuses this request, whatever the browser shows.
    </StatePanel>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [sidebar, setSidebar] = usePreference<"expanded" | "collapsed">(PREF.sidebar, "expanded");
  const collapsed = sidebar === "collapsed";
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      } else if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebar(collapsed ? "expanded" : "collapsed");
      } else if (e.key === "?" && !isTyping(e)) {
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapsed, setSidebar]);

  return (
    <div className="flex min-h-dvh bg-background text-foreground">
      <a
        href="#main"
        className="sr-only z-50 rounded bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Sidebar
        collapsed={collapsed}
        onToggle={() => setSidebar(collapsed ? "expanded" : "collapsed")}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <Topbar
          onOpenSearch={() => setSearchOpen(true)}
          onShowShortcuts={() => setShortcutsOpen(true)}
        />
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <WorkspaceGate>
            <RoleGate>{children}</RoleGate>
          </WorkspaceGate>
        </main>
        <footer className="border-t px-6 py-3 text-xs text-muted-foreground">
          Engage OS ·{" "}
          <Link href="/privacy" className="hover:text-foreground">
            Privacy
          </Link>{" "}
          ·{" "}
          <Link href="/terms" className="hover:text-foreground">
            Terms
          </Link>
        </footer>
      </div>
      <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Work faster across the dashboard.</DialogDescription>
          </DialogHeader>
          <dl className="space-y-2 text-sm">
            {SHORTCUTS.map(([k, label]) => (
              <div key={k} className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>
                  <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
                </dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </div>
  );
}
