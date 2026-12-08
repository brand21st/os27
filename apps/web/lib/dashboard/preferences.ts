"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Small localStorage-backed preference store shared across tabs.
 * Server render always uses the fallback, so markup hydrates consistently.
 */

const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key?.startsWith("eos.")) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable (private mode) — keep in-memory behaviour */
  }
  listeners.forEach((l) => l());
}

export function usePreference<T extends string>(key: string, fallback: T): [T, (value: T) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => (read(key) as T | null) ?? fallback,
    () => fallback,
  );
  const set = useCallback((v: T) => writePreference(key, v), [key]);
  return [value, set];
}

export const PREF = {
  theme: "eos.theme",
  sidebar: "eos.sidebar",
  demo: "eos.demo",
  demoOrg: "eos.demo.org",
  demoBusiness: "eos.demo.business",
  liveOrg: "eos.live.org",
  demoRole: "eos.demo.role",
} as const;

export type ThemePreference = "light" | "dark" | "system";

export function useDemoMode(): [boolean, (on: boolean) => void] {
  const [value, set] = usePreference<"on" | "off">(PREF.demo, "off");
  return [value === "on", (on) => set(on ? "on" : "off")];
}
