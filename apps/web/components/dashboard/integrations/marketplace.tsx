"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import {
  CATEGORY_LABEL,
  INTEGRATIONS,
  type Integration,
  type IntegrationCategory,
} from "@/lib/dashboard/integrations-catalog";
import { cn } from "@/lib/utils";
import { DemoBadge, PageHeader } from "../states";
import { useWorkspace } from "../workspace-context";
import { ConnectionBadge, Logo, connectionLine, useConnection } from "./status";

type Filter = "all" | "available" | "coming_soon";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "available", label: "Available now" },
  { value: "coming_soon", label: "Coming soon" },
];
const ORDER: IntegrationCategory[] = ["developer", "messaging", "commerce", "crm"];

function Card({ i, now }: { i: Integration; now: number }) {
  const c = useConnection(i, now);
  const line = connectionLine(c);
  return (
    <li className="flex flex-col rounded-lg border bg-card p-4">
      <div className="flex items-start gap-3">
        <Logo i={i} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">{i.name}</h3>
            <ConnectionBadge c={c} />
          </div>
        </div>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{i.summary}</p>
      {line && (
        <p
          className={cn(
            "mt-2 text-xs",
            c.kind === "connected" && c.warning
              ? "text-amber-700 dark:text-amber-300"
              : "text-muted-foreground",
          )}
        >
          {line}
        </p>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        {i.configureHref && (
          <Button size="sm" nativeButton={false} render={<Link href={i.configureHref} />}>
            {c.kind === "not_set_up" ? "Set up" : "Configure"}
          </Button>
        )}
        <Button
          size="sm"
          variant={i.configureHref ? "ghost" : "outline"}
          nativeButton={false}
          render={<Link href={`/dashboard/integrations/${i.id}`} />}
        >
          {i.availability === "available" ? "Sync history" : "What’s planned"} <ArrowRight />
        </Button>
      </div>
    </li>
  );
}

export function IntegrationsPage() {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const [filter, setFilter] = useState<Filter>("all");
  const shown = INTEGRATIONS.filter((i) => filter === "all" || i.availability === filter);
  const groups = ORDER.map((cat) => ({
    cat,
    items: shown.filter((i) => i.category === cat),
  })).filter((g) => g.items.length > 0);
  const soon = INTEGRATIONS.filter((i) => i.availability === "coming_soon").length;

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">Integrations {demo && <DemoBadge />}</span>
        }
        description="Connect Engage OS to the tools you already use."
        actions={
          <div role="radiogroup" aria-label="Show" className="inline-flex rounded-md border p-0.5">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                role="radio"
                aria-checked={filter === f.value}
                onClick={() => setFilter(f.value)}
                className={cn(
                  "rounded px-3 py-1 text-sm transition-colors",
                  filter === f.value
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        }
      />
      <p className="flex items-start gap-1.5 rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        {soon} connectors are still being built and are marked Coming soon
        {demo ? ", in demo mode too" : ""}. Until they ship, the Custom API and Webhooks can do most
        of the same jobs.
      </p>

      {groups.map((g) => (
        <section key={g.cat} className="space-y-2">
          <h2 className="text-sm font-medium text-muted-foreground">{CATEGORY_LABEL[g.cat]}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {g.items.map((i) => (
              <Card key={i.id} i={i} now={now} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
