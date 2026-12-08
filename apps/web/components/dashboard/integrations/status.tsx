"use client";

import type { ApiKey, WebhookEndpoint } from "@/lib/dashboard/contracts";
import { isKeyActive } from "@/lib/dashboard/demo-integrations";
import { useApiKeys, useWebhooks } from "@/lib/dashboard/integration-queries";
import type { Integration } from "@/lib/dashboard/integrations-catalog";
import { cn } from "@/lib/utils";

export type Connection =
  | { kind: "coming_soon" }
  | { kind: "loading" }
  | { kind: "unknown" }
  | { kind: "not_set_up" }
  | { kind: "connected"; detail: string; warning?: string };

function apiStatus(keys: ApiKey[], now: number): Connection {
  const active = keys.filter((k) => isKeyActive(k, now)).length;
  if (active === 0) return { kind: "not_set_up" };
  return { kind: "connected", detail: `${active} active key${active === 1 ? "" : "s"}` };
}

function webhookStatus(endpoints: WebhookEndpoint[]): Connection {
  if (endpoints.length === 0) return { kind: "not_set_up" };
  const on = endpoints.filter((e) => e.status === "active");
  const failing = on.filter((e) => e.failureStreak > 0).length;
  const auto = endpoints.filter((e) => e.autoDisabled).length;
  const warning = auto
    ? `${auto} turned off after failures`
    : failing
      ? `${failing} failing`
      : undefined;
  if (on.length === 0)
    return {
      kind: "connected",
      detail: "All endpoints off",
      warning: warning ?? "Nothing is being sent",
    };
  return {
    kind: "connected",
    detail: `${on.length} endpoint${on.length === 1 ? "" : "s"} on`,
    warning,
  };
}

/** Real status for integrations that exist; "coming soon" for the rest, in demo and live. */
export function useConnection(i: Integration, now: number): Connection {
  const keys = useApiKeys();
  const hooks = useWebhooks();
  if (i.availability === "coming_soon") return { kind: "coming_soon" };
  const q = i.id === "api" ? keys : hooks;
  if (q.isPending) return { kind: "loading" };
  if (q.error) return { kind: "unknown" };
  return i.id === "api" ? apiStatus(keys.data ?? [], now) : webhookStatus(hooks.data ?? []);
}

const PILL =
  "inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap";

export function ConnectionBadge({ c }: { c: Connection }) {
  const [label, tone] =
    c.kind === "coming_soon"
      ? ["Coming soon", "border-border bg-muted text-muted-foreground"]
      : c.kind === "loading"
        ? ["Checking…", "border-border text-muted-foreground"]
        : c.kind === "unknown"
          ? ["Status unavailable", "border-border text-muted-foreground"]
          : c.kind === "not_set_up"
            ? ["Not set up", "border-border text-foreground"]
            : c.warning
              ? [
                  "Needs attention",
                  "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                ]
              : [
                  "Connected",
                  "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                ];
  return <span className={cn(PILL, tone)}>{label}</span>;
}

export function connectionLine(c: Connection) {
  if (c.kind !== "connected") return null;
  return c.warning ? `${c.detail} · ${c.warning}` : c.detail;
}

export function Logo({ i, size = "md" }: { i: Integration; size?: "md" | "lg" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg font-mono font-semibold",
        size === "lg" ? "size-12 text-base" : "size-9 text-sm",
        i.tone,
      )}
    >
      {i.mark}
    </span>
  );
}
