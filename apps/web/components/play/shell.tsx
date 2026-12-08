"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { FlaskConical, Gift, Home, Map, ScanLine, Trophy, WifiOff, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, shouldRetry } from "@/lib/dashboard/api";
import type { PlayCampaign, PlayerState } from "@/lib/play/contracts";
import { isDemoSlug } from "@/lib/play/demo-play";
import { usePlayCampaign, usePlayer } from "@/lib/play/play-queries";
import { cn } from "@/lib/utils";

export function PlayProviders({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 15_000, retry: shouldRetry, refetchOnWindowFocus: true },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster position="top-center" />
    </QueryClientProvider>
  );
}

export function useSlug() {
  return useParams<{ slug: string }>().slug;
}

const TABS = [
  { path: "", label: "Home", icon: Home },
  { path: "/map", label: "Map", icon: Map },
  { path: "/scan", label: "Scan", icon: ScanLine },
  { path: "/rewards", label: "Rewards", icon: Gift },
  { path: "/leaderboard", label: "Ranks", icon: Trophy },
] as const;

export function PlayShell({ children }: { children: ReactNode }) {
  const slug = useSlug();
  const pathname = usePathname();
  const demo = isDemoSlug(slug);
  const base = `/play/${slug}`;
  const campaign = usePlayCampaign(slug);
  return (
    <div className="flex min-h-dvh flex-col bg-muted/40 text-foreground">
      {demo && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 bg-amber-500/15 px-4 py-1.5 text-center text-xs text-amber-900 dark:text-amber-200"
        >
          <FlaskConical className="size-3.5 shrink-0" />
          <span>
            <strong>Demo game.</strong> Nothing here is real, and progress is lost when you close
            the tab.
          </span>
        </div>
      )}
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-12 max-w-md items-center gap-2 px-4">
          <span className="grid size-6 place-items-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground">
            E
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">
            {campaign.data?.name ?? "Engage"}
          </span>
          {campaign.data && (
            <span className="truncate text-xs text-muted-foreground">
              {campaign.data.organiser}
            </span>
          )}
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-md flex-1 px-4 pt-4 pb-24">
        {children}
      </main>
      <nav
        aria-label="Game"
        className="fixed inset-x-0 bottom-0 z-10 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
      >
        <ul className="mx-auto grid max-w-md grid-cols-5">
          {TABS.map(({ path, label, icon: Icon }) => {
            const href = base + path;
            const active = path === "" ? pathname === base : pathname.startsWith(href);
            return (
              <li key={label}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] outline-none focus-visible:bg-muted",
                    active ? "font-medium text-primary" : "text-muted-foreground",
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

export function PlayShellFallback({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-muted/40">
      <div className="mx-auto max-w-md px-4 pt-16">{children}</div>
    </div>
  );
}

/** Loads the game and the player, and handles every non-happy state the same way. */
export function PlayGate({
  children,
}: {
  children: (g: PlayCampaign, me: PlayerState | null, slug: string) => ReactNode;
}) {
  const slug = useSlug();
  const campaign = usePlayCampaign(slug);
  const me = usePlayer(slug);
  if (campaign.isPending || me.isPending)
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading the game">
        <Skeleton className="h-28" />
        <Skeleton className="h-40" />
      </div>
    );
  const error = campaign.error ?? me.error;
  if (error) {
    const missing =
      error instanceof ApiError
        ? error.kind === "not-implemented"
        : /no game at this address/i.test(error.message);
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border bg-background p-8 text-center">
        {missing ? (
          <SearchX className="size-8 text-muted-foreground" />
        ) : (
          <WifiOff className="size-8 text-muted-foreground" />
        )}
        <h1 className="text-base font-semibold">
          {missing ? "We couldn’t find this game" : "Can’t connect right now"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {missing
            ? "Check the link on the poster, or scan the QR code again."
            : "Check your internet connection and try again."}
        </p>
        {!missing && (
          <Button
            variant="outline"
            onClick={() => {
              campaign.refetch();
              me.refetch();
            }}
          >
            Try again
          </Button>
        )}
      </div>
    );
  }
  return <>{children(campaign.data!, me.data ?? null, slug)}</>;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section className={cn("rounded-xl border bg-background p-4", className)}>{children}</section>
  );
}

export function JoinFirst({ slug }: { slug: string }) {
  return (
    <Card className="text-center">
      <p className="text-sm text-muted-foreground">Join the game to take part.</p>
      <Button className="mt-3" nativeButton={false} render={<Link href={`/play/${slug}`} />}>
        Join now
      </Button>
    </Card>
  );
}

export const dateText = (d: string) =>
  new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
