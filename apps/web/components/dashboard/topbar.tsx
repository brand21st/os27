"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Check,
  ChevronRight,
  ChevronsUpDown,
  ExternalLink,
  ShieldCheck,
  FlaskConical,
  Keyboard,
  LogIn,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Search,
  Sparkles,
  Store,
  Sun,
} from "lucide-react";
import { Suspense, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { findModuleByPath } from "@/lib/dashboard/modules";
import { PREF, usePreference, type ThemePreference } from "@/lib/dashboard/preferences";
import { Logo, OrgSwitcher, SidebarNav } from "./sidebar";
import { DemoBadge } from "./states";
import { useAuth } from "@/lib/auth/auth-context";
import { useWorkspace } from "./workspace-context";

const SUB_PAGES: Record<string, string> = {
  create: "Create campaign",
  templates: "Templates",
  new: "New",
  edit: "Edit",
  design: "Studio",
  roles: "Roles",
  "audit-log": "Audit log",
  plans: "Plans",
  webhooks: "Webhooks",
  map: "Map",
  gifts: "Gift desk",
  fraud: "Fraud monitoring",
  reports: "Reports",
  levels: "Levels",
  achievements: "Achievements",
  packages: "Packages",
  report: "Report",
};

function Breadcrumbs() {
  const pathname = usePathname();
  const mod = findModuleByPath(pathname);
  const crumbs: { label: string; href?: string }[] = [{ label: "Dashboard", href: "/dashboard" }];
  if (mod && mod.href !== "/dashboard") crumbs.push({ label: mod.label, href: mod.href });
  if (mod?.id === "overview") crumbs.push({ label: "Overview" });
  const rest = mod ? pathname.slice(mod.href.length).split("/").filter(Boolean) : [];
  rest.forEach((seg) => crumbs.push({ label: SUB_PAGES[seg] ?? "Details" }));

  return (
    <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1 text-sm md:flex">
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1;
        return (
          <span key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
            {c.href && !last ? (
              <Link href={c.href} className="truncate text-muted-foreground hover:text-foreground">
                {c.label}
              </Link>
            ) : (
              <span aria-current={last ? "page" : undefined} className="truncate font-medium">
                {c.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}

function BusinessSwitcher() {
  const { org, businessId, setBusinessId } = useWorkspace();
  const businesses = org?.businesses ?? [];
  const current = businesses.find((b) => b.id === businessId) ?? businesses[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={!org}
        className="hidden h-8 items-center gap-1.5 rounded-md border bg-card px-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 sm:flex"
        aria-label="Switch business or branch"
        title={org ? undefined : "Businesses and branches appear after sign-in"}
      >
        <Store className="size-3.5 text-muted-foreground" />
        <span className="max-w-36 truncate">{current?.name ?? "No business"}</span>
        <ChevronsUpDown className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56" align="start">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Business &amp; branch</DropdownMenuLabel>
          {businesses.map((b) => (
            <DropdownMenuItem key={b.id} onClick={() => setBusinessId(b.id)}>
              <span className="flex-1 truncate">{b.name}</span>
              {b.id === current?.id && <Check className="size-3.5" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Notifications() {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label="Notifications" />}>
        <Bell />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <p className="text-sm font-medium">Notifications</p>
        <p className="text-sm text-muted-foreground">
          You’re all caught up. Campaign, reward and system alerts will appear here once the event
          pipeline ships (M6).
        </p>
      </PopoverContent>
    </Popover>
  );
}

function AssistantSheetBody({ onNavigate }: { onNavigate: () => void }) {
  const { demo } = useWorkspace();
  return (
    <div className="mx-4 space-y-3">
      <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        {demo
          ? "In demo mode the assistant answers from the demo figures using fixed rules, not an AI model."
          : "The assistant needs the analytics service (M6) and the intelligence service before it can answer from your real business data, so it isn’t switched on yet."}
        <ul className="mt-3 list-disc space-y-1 pl-4">
          <li>“How can I increase repeat customers?”</li>
          <li>“Which campaign is performing best?”</li>
          <li>“Which store location generates the most engagement?”</li>
        </ul>
      </div>
      <Button
        className="w-full"
        nativeButton={false}
        render={<Link href="/dashboard/intelligence" onClick={onNavigate} />}
      >
        Open AI Intelligence
      </Button>
    </div>
  );
}

function AssistantSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" /> AI assistant
          </SheetTitle>
          <SheetDescription>
            Ask questions about your campaigns, customers and locations. Answers will cite the
            metrics they use, and any campaign the assistant proposes needs your approval before it
            runs.
          </SheetDescription>
        </SheetHeader>
        <AssistantSheetBody onNavigate={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function ProfileMenu({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const { user, demo, setDemo } = useWorkspace();
  const auth = useAuth();
  const [theme, setTheme] = usePreference<ThemePreference>(PREF.theme, "light");
  const initials = user ? `${user.firstName[0] ?? ""}${user.lastName[0] ?? ""}` || "?" : "?";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="grid size-8 place-items-center rounded-full border bg-muted text-xs font-semibold outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
        aria-label="Profile menu"
      >
        {initials}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            {user ? (
              <span className="block">
                <span className="block font-medium text-foreground">
                  {user.firstName} {user.lastName}
                </span>
                <span className="block text-xs">{user.email}</span>
              </span>
            ) : (
              "Not signed in"
            )}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          closeOnClick={false}
          onClick={() => setDemo(!demo)}
          // The switch is decorative, so expose the on/off state on the item itself.
          role="menuitemcheckbox"
          aria-checked={demo}
          className="justify-between"
        >
          <span className="flex items-center gap-1.5">
            <FlaskConical /> Demo mode
          </span>
          <Switch checked={demo} tabIndex={-1} aria-hidden className="pointer-events-none" />
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {theme === "dark" ? <Moon /> : theme === "system" ? <Monitor /> : <Sun />} Theme
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={theme}
              onValueChange={(v) => setTheme(v as ThemePreference)}
            >
              <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onClick={onShowShortcuts}>
          <Keyboard /> Keyboard shortcuts
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link href="/" />}>
          <ExternalLink /> Engage OS website
        </DropdownMenuItem>
        {demo && (
          // Live access comes from the platform_admins table once sign-in ships, not from here.
          <DropdownMenuItem render={<Link href="/admin" />}>
            <ShieldCheck /> Platform admin (demo)
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {auth.status === "signed-in" ? (
          <DropdownMenuItem onClick={() => void auth.signOut()}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem render={<Link href="/login?next=/dashboard" />}>
            <LogIn /> Sign in
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = usePreference<ThemePreference>(PREF.theme, "light");
  const next: ThemePreference = theme === "dark" ? "light" : "dark";
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Switch to ${next} theme`}
      onClick={() => setTheme(next)}
      className="hidden sm:inline-flex"
    >
      {theme === "dark" ? <Sun /> : <Moon />}
    </Button>
  );
}

export function Topbar({
  onOpenSearch,
  onShowShortcuts,
}: {
  onOpenSearch: () => void;
  onShowShortcuts: () => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const { demo } = useWorkspace();

  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur sm:px-4">
      <Button
        variant="ghost"
        size="icon"
        className="lg:hidden"
        aria-label="Open navigation"
        onClick={() => setMobileOpen(true)}
      >
        <Menu />
      </Button>
      <div className="lg:hidden">
        <Logo />
      </div>
      {/* Breadcrumbs read the URL, which streams in after prerendering on dynamic routes. */}
      <Suspense fallback={null}>
        <Breadcrumbs />
      </Suspense>
      {demo && <DemoBadge className="hidden md:inline-flex" label="Demo mode" />}

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <BusinessSwitcher />
        <button
          type="button"
          onClick={onOpenSearch}
          className={cn(
            "flex h-8 items-center gap-2 rounded-md border bg-card px-2 text-sm text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
            "w-8 justify-center sm:w-40 sm:justify-start xl:w-52",
          )}
          aria-label="Search (Ctrl or Command K)"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="hidden flex-1 text-left sm:inline">Search…</span>
          <kbd className="hidden rounded border bg-muted px-1 font-mono text-[10px] sm:inline">
            ⌘K
          </kbd>
        </button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setAiOpen(true)}
          aria-label="Open AI assistant"
        >
          <Sparkles className="text-primary" />
          <span className="hidden md:inline">Ask AI</span>
        </Button>
        <Notifications />
        <ThemeToggle />
        <ProfileMenu onShowShortcuts={onShowShortcuts} />
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 gap-0 p-0" showCloseButton={false}>
          <SheetHeader className="border-b">
            <SheetTitle>
              <Logo />
            </SheetTitle>
            <SheetDescription className="sr-only">Dashboard navigation</SheetDescription>
          </SheetHeader>
          <div className="space-y-3 overflow-y-auto p-3">
            <OrgSwitcher collapsed={false} />
            <SidebarNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
      <AssistantSheet open={aiOpen} onOpenChange={setAiOpen} />
    </header>
  );
}
