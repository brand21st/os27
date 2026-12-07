"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/dashboard/api";
import { getInsforge, insforgeConfigured } from "@/lib/insforge";

export type LiveState = "off" | "connecting" | "live" | "unavailable";

/**
 * Subscribes to the organization's realtime stats channel (`GET /analytics/live`) and refetches
 * the given query keys whenever the worker publishes `stats_updated`. Messages only say
 * "something changed": the numbers always come from the API.
 */
export function useLiveStats(orgId: string | null, keys: readonly (readonly unknown[])[]) {
  const qc = useQueryClient();
  // Keyed by organization so switching organizations reads as "connecting" without a
  // synchronous state reset inside the effect.
  const [result, setResult] = useState<{ orgId: string; state: LiveState } | null>(null);
  const keyString = JSON.stringify(keys);

  useEffect(() => {
    if (!orgId || !insforgeConfigured) return;
    let cancelled = false;
    let channel: string | null = null;
    let event: string | null = null;
    const realtime = getInsforge().realtime;
    const parsed = JSON.parse(keyString) as unknown[][];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onUpdate = () => {
      // Coalesce bursts (a busy stall can verify several visits a second).
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        for (const queryKey of parsed) void qc.invalidateQueries({ queryKey });
      }, 750);
    };

    (async () => {
      try {
        const live = await apiFetch<{ channel: string; event: string }>("/analytics/live", {
          org: orgId,
        });
        if (cancelled) return;
        channel = live.channel;
        event = live.event;
        await realtime.connect();
        const res = await realtime.subscribe(channel);
        if (cancelled) return;
        if (!res.ok) throw new Error("subscribe failed");
        realtime.on(event, onUpdate);
        setResult({ orgId, state: "live" });
      } catch {
        if (!cancelled) setResult({ orgId, state: "unavailable" });
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (event) realtime.off(event, onUpdate);
      if (channel) realtime.unsubscribe(channel);
    };
  }, [orgId, keyString, qc]);

  if (!orgId || !insforgeConfigured) return "off" satisfies LiveState;
  return result?.orgId === orgId ? result.state : ("connecting" satisfies LiveState);
}
