"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth/auth-context";
import { apiFetch } from "@/lib/dashboard/api";

// Browser notifications for customers (phase 6). The subscription is the opt-in: it is made
// per organization, only after the customer turns the switch on, and removed when they turn
// it off. Endpoints go in request bodies, never in URLs.

const customer = { org: null } as const;
const SW_URL = "/push-sw.js";

export interface PushConfig {
  available: boolean;
  publicKey: string | null;
}

/** Whether this browser can do web push at all. */
export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function keyBytes(base64url: string) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function existingSubscription() {
  const reg = await navigator.serviceWorker.getRegistration(SW_URL);
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export function usePushConfig() {
  return useQuery({
    queryKey: ["fest", "push-config"],
    staleTime: 10 * 60_000,
    enabled: pushSupported(),
    queryFn: () => apiFetch<PushConfig>("/public/push/config", customer),
  });
}

/** Organizations this browser gets notifications from (empty when not subscribed). */
export function usePushStatus(enabled: boolean) {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["fest", "push-status"],
    enabled: enabled && status === "signed-in",
    queryFn: async (): Promise<string[]> => {
      const sub = await existingSubscription();
      if (!sub) return [];
      const r = await apiFetch<{ organizationIds: string[] }>("/me/push/status", {
        ...customer,
        method: "POST",
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      return r.organizationIds;
    },
  });
}

export function useSetPush(publicKey: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ organizationId, on }: { organizationId: string; on: boolean }) => {
      if (!on) {
        const sub = await existingSubscription();
        if (!sub) return;
        await apiFetch("/me/push/subscriptions/remove", {
          ...customer,
          method: "POST",
          body: JSON.stringify({ organizationId, endpoint: sub.endpoint }),
        });
        return;
      }
      if (!publicKey) throw new Error("Notifications aren’t available right now.");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error(
          "Notifications are blocked for this site. Allow them in your browser settings.",
        );
      }
      const reg = await navigator.serviceWorker.register(SW_URL);
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(publicKey),
        }));
      const json = sub.toJSON();
      await apiFetch("/me/push/subscriptions", {
        ...customer,
        method: "POST",
        body: JSON.stringify({
          organizationId,
          subscription: { endpoint: json.endpoint, keys: json.keys },
        }),
      });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["fest", "push-status"] }),
  });
}
