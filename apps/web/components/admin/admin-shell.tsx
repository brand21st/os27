"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import {
  Activity,
  ArrowLeft,
  Building2,
  CreditCard,
  FlaskConical,
  Gauge,
  HeartPulse,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/dashboard/workspace-context";

export const ADMIN_NAV = [
  { href: "/admin", label: "Platform usage", icon: Gauge },
  { href: "/admin/organizations", label: "Organisations", icon: Building2 },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/system-health", label: "System health", icon: HeartPulse },
  { href: "/admin/api", label: "API monitoring", icon: Activity },
  { href: "/admin/billing", label: "Billing", icon: CreditCard },
  { href: "/admin/security", label: "Security log", icon: ShieldAlert },
] as const;

const isActive = (pathname: string, href: string) =>
  href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);

/**
 * The active item depends on the URL, which isn't known while a dynamic route prerenders: the
 * fallback renders the same links with nothing active, then the real nav streams in.
 */
function Nav({ horizontal }: { horizontal?: boolean }) {
  return (
    <Suspense fallback={<NavList horizontal={horizontal} pathname="" />}>
      <NavWithPath horizontal={horizontal} />
    </Suspense>
  );
}

function NavWithPath({ horizontal }: { horizontal?: boolean }) {
  return <NavList horizontal={horizontal} pathname={usePathname()} />;
}

function NavList({ horizontal, pathname }: { horizontal?: boolean; pathname: string }) {
  return (
    <nav
      aria-label="Platform admin"
      className={cn(
        horizontal
          ? "flex gap-1 overflow-x-auto border-b px-4 py-2 [scrollbar-width:none] lg:hidden"
          : "flex flex-col gap-0.5",
      )}
    >
      {ADMIN_NAV.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2 text-sm whitespace-nowrap text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
              active && "bg-muted font-medium text-foreground",
            )}
          >
            <Icon className={cn("size-4 shrink-0", active && "text-primary")} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { demo, setDemo } = useWorkspace();
  return (
    <div className="flex min-h-dvh bg-background text-foreground">
      <a
        href="#main"
        className="sr-only z-50 rounded bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r bg-card/60 lg:flex">
        <div className="flex h-12 items-center gap-2 px-3">
          <span className="grid size-6 place-items-center rounded-md bg-foreground text-[11px] font-bold text-background">
            E
          </span>
          <span className="text-sm font-semibold tracking-tight">Engage OS</span>
          <span className="rounded border border-rose-500/40 bg-rose-500/10 px-1.5 text-[10px] font-semibold tracking-wide text-rose-700 uppercase dark:text-rose-300">
            Platform
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
          <Nav />
        </div>
        <div className="border-t p-2">
          <Link
            href="/dashboard"
            className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-4" /> Organisation dashboard
          </Link>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {demo && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-800 dark:text-amber-200"
          >
            <span className="flex items-center gap-2">
              <FlaskConical className="size-3.5 shrink-0" />
              <span>
                <strong>Demo mode.</strong> Organisations, figures and events are illustrative.
                Nothing you do is saved.
              </span>
            </span>
            <button
              type="button"
              onClick={() => setDemo(false)}
              className="font-medium underline underline-offset-2"
            >
              Exit demo
            </button>
          </div>
        )}
        <header className="flex h-12 items-center justify-between gap-3 border-b px-4 sm:px-6 lg:px-8">
          <p className="flex items-center gap-2 text-sm font-medium">
            <ShieldCheck className="size-4 text-rose-600 dark:text-rose-400" /> Platform admin
          </p>
          <Link
            href="/dashboard"
            className="text-sm text-muted-foreground hover:text-foreground lg:hidden"
          >
            Dashboard
          </Link>
        </header>
        <Nav horizontal />
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
        <footer className="border-t px-6 py-3 text-xs text-muted-foreground">
          Platform admin access is checked by the API on every request and every action is logged.
        </footer>
      </div>
    </div>
  );
}
