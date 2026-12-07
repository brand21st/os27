"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { FlaskConical } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PREF, usePreference } from "@/lib/dashboard/preferences";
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
  const { demo, setDemo } = useWorkspace();
  if (!demo) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-800 dark:text-amber-200"
    >
      <FlaskConical className="size-3.5" />
      <span>
        <strong>Demo mode.</strong> Figures, organisations and customers are illustrative. Nothing
        you do is saved.
      </span>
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
          <WorkspaceGate>{children}</WorkspaceGate>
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
