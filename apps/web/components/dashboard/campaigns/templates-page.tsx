"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CAMPAIGN_TYPES } from "@/lib/dashboard/campaign-types";
import { DemoBadge, PageHeader } from "../states";
import { useWorkspace } from "../workspace-context";

export function TemplatesPage() {
  const { demo } = useWorkspace();
  const liveCount = CAMPAIGN_TYPES.filter((t) => t.engineLive).length;
  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Campaign templates {demo && <DemoBadge label="Demo mode" />}
          </span>
        }
        description={
          liveCount === 0 && !demo
            ? "Templates unlock as each campaign engine goes live on the API. None are live yet — turn on demo mode to try them."
            : "Start from a proven format, then adjust audience, rules, rewards and branding."
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {CAMPAIGN_TYPES.map((t) => {
          const Icon = t.icon;
          const usable = demo || t.engineLive;
          return (
            <article
              key={t.type}
              className="flex flex-col overflow-hidden rounded-lg border bg-card"
            >
              <div className="relative flex h-28 items-center justify-center border-b bg-muted/40 dot-grid-light dark:dot-grid">
                <span className="grid size-12 place-items-center rounded-xl border bg-card shadow-xs">
                  <Icon className="size-5 text-primary" />
                </span>
                <span className="absolute top-2 right-2 rounded border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {t.engineLive ? "Live" : `Engine · ${t.milestone}`}
                </span>
              </div>
              <div className="flex flex-1 flex-col gap-3 p-4">
                <div>
                  <h2 className="text-sm font-medium">{t.label}</h2>
                  <p className="text-xs text-primary">{t.objective}</p>
                </div>
                <p className="text-sm text-muted-foreground">{t.description}</p>
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {t.requires.map((r) => (
                    <li key={r} className="flex items-center gap-1.5">
                      <Check className="size-3 text-muted-foreground/70" /> {r}
                    </li>
                  ))}
                </ul>
                <div className="mt-auto pt-1">
                  {usable ? (
                    <Button
                      size="sm"
                      className="w-full"
                      nativeButton={false}
                      render={<Link href={`/dashboard/campaigns/create?template=${t.type}`} />}
                    >
                      Use template
                    </Button>
                  ) : (
                    <Tooltip>
                      <TooltipTrigger render={<span className="block" tabIndex={0} />}>
                        <Button size="sm" variant="outline" className="w-full" disabled>
                          Use template
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        The {t.label} engine ships with {t.milestone}.
                      </TooltipContent>
                    </Tooltip>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
