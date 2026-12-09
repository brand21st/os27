"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth/auth-context";
import { ApiError, apiFetch } from "./api";

/** One signed-in device, from GET /sessions. */
export interface SignInSession {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

const KEY = ["sessions"] as const;

/** The signed-in user's live sessions (personal, not per organisation). */
export function useSessions() {
  const auth = useAuth();
  return useQuery({
    queryKey: KEY,
    enabled: auth.status === "signed-in",
    queryFn: () =>
      apiFetch<{ items: SignInSession[] }>("/sessions", { org: null }).then((r) => r.items),
  });
}

const failed = (fallback: string) => (err: unknown) =>
  toast.error(err instanceof ApiError ? err.message : fallback);

export function useRevokeSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/sessions/${id}`, { method: "DELETE", org: null }),
    onSuccess: () => {
      toast.success("Signed out that device");
      return qc.invalidateQueries({ queryKey: KEY });
    },
    onError: failed("Couldn't sign out that device"),
  });
}

export function useRevokeOtherSessions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<{ revoked: number }>("/sessions/revoke-others", { method: "POST", org: null }),
    onSuccess: ({ revoked }) => {
      toast.success(
        revoked === 0
          ? "No other devices were signed in"
          : `Signed out ${revoked} other ${revoked === 1 ? "device" : "devices"}`,
      );
      return qc.invalidateQueries({ queryKey: KEY });
    },
    onError: failed("Couldn't sign out your other devices"),
  });
}

/** "Chrome on Windows" from a user-agent string; good enough to recognise a device. */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const ua = userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  const os = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? "Unknown device";
}
