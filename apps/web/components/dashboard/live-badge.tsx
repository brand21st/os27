"use client";

import { cn } from "@/lib/utils";
import type { LiveState } from "@/lib/dashboard/live";

/** Shows whether figures refresh on their own (realtime) or only on reload. */
export function LiveBadge({ state }: { state: LiveState }) {
  if (state === "off") return null;
  const label =
    state === "live" ? "Live" : state === "connecting" ? "Connecting" : "Updates paused";
  return (
    <span
      role="status"
      title={
        state === "unavailable"
          ? "Couldn't open the live channel. Figures update when you reload."
          : undefined
      }
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground"
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          state === "live" && "bg-emerald-500 motion-safe:animate-pulse",
          state === "connecting" && "bg-amber-500",
          state === "unavailable" && "bg-muted-foreground/50",
        )}
      />
      {label}
    </span>
  );
}
