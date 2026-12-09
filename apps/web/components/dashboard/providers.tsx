"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { shouldRetry } from "@/lib/dashboard/api";
import { PREF, usePreference, type ThemePreference } from "@/lib/dashboard/preferences";
import { AuthProvider } from "@/lib/auth/auth-context";
import { WorkspaceProvider } from "./workspace-context";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribeSystemTheme(cb: () => void) {
  const mq = window.matchMedia(DARK_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** The dashboard's theme after resolving "system" (for widgets that style themselves). */
export function useResolvedTheme(): "light" | "dark" {
  const [pref] = usePreference<ThemePreference>(PREF.theme, "light");
  const systemDark = useSyncExternalStore(
    subscribeSystemTheme,
    () => window.matchMedia(DARK_QUERY).matches,
    () => false,
  );
  return pref === "dark" || (pref === "system" && systemDark) ? "dark" : "light";
}

/** Applies the theme to <html> while the dashboard is mounted; the marketing site stays light. */
function ThemeSync() {
  const theme = useResolvedTheme();
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.style.colorScheme = theme;
    return () => {
      root.classList.remove("dark");
      root.style.colorScheme = "";
    };
  }, [theme]);
  return null;
}

export function DashboardProviders({ children }: { children: ReactNode }) {
  const theme = useResolvedTheme();
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, retry: shouldRetry, refetchOnWindowFocus: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <WorkspaceProvider>
          <TooltipProvider delay={300}>
            <ThemeSync />
            {children}
            <Toaster theme={theme} position="bottom-right" closeButton />
          </TooltipProvider>
        </WorkspaceProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
