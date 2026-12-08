"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, ChevronRight, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Recommendation } from "@/lib/dashboard/contracts";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { formatDate } from "@/lib/dashboard/format";
import { useDecideRecommendation, useRecommendations } from "@/lib/dashboard/queries";
import { DemoBadge, QueryErrorState } from "../states";

const PRIORITY: Record<Recommendation["priority"], string> = {
  high: "text-red-600 dark:text-red-400",
  medium: "text-amber-600 dark:text-amber-400",
  low: "text-muted-foreground",
};

function GatedButton({
  allowed,
  reason,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { allowed: boolean; reason?: string }) {
  if (allowed) return <Button {...props}>{children}</Button>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} />}>
        <Button {...props} disabled>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-60">{reason}</TooltipContent>
    </Tooltip>
  );
}

function RecommendationDialog({
  rec,
  onOpenChange,
}: {
  rec: Recommendation | null;
  onOpenChange: (open: boolean) => void;
}) {
  const decide = useDecideRecommendation();
  const can = useCanWrite("recommendations");
  if (!rec) return null;
  const decided = rec.approval !== "pending";
  return (
    <Dialog open={!!rec} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2">
            {rec.isExample && <DemoBadge label="Example" />}
            <span className={cn("text-xs font-medium capitalize", PRIORITY[rec.priority])}>
              {rec.priority} priority
            </span>
          </div>
          <DialogTitle>{rec.title}</DialogTitle>
          <DialogDescription>
            Analysis period {formatDate(rec.analysisPeriod.from)} –{" "}
            {formatDate(rec.analysisPeriod.to)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground uppercase">
              Supporting metrics
            </p>
            <dl className="grid grid-cols-2 gap-2">
              {rec.evidence.map((e) => (
                <div key={e.label} className="rounded-md border p-2">
                  <dt className="text-xs text-muted-foreground">{e.label}</dt>
                  <dd className="font-semibold tabular">{e.value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground uppercase">Objective</p>
            <p>{rec.objective}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground uppercase">Suggested action</p>
            <p>{rec.suggestedAction}</p>
          </div>
          <p className="text-xs text-muted-foreground">
            Approving records your decision. Nothing is sent to customers until you create and
            publish a campaign.
          </p>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href="/dashboard/campaigns/create" />}
          >
            Create campaign
          </Button>
          <GatedButton
            variant="ghost"
            allowed={can.allowed && !decided}
            reason={decided ? `Already ${rec.approval}` : can.reason}
            onClick={() =>
              decide.mutate(
                { id: rec.id, decision: "dismissed" },
                { onSuccess: () => onOpenChange(false) },
              )
            }
          >
            <X /> Dismiss
          </GatedButton>
          <GatedButton
            allowed={can.allowed && !decided}
            reason={decided ? `Already ${rec.approval}` : can.reason}
            onClick={() =>
              decide.mutate(
                { id: rec.id, decision: "approved" },
                { onSuccess: () => onOpenChange(false) },
              )
            }
          >
            <Check /> Approve
          </GatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AiGrowthCard({ className }: { className?: string }) {
  const { data, error, isPending, refetch } = useRecommendations();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = data?.find((r) => r.id === openId) ?? null;
  const pending = data?.filter((r) => r.approval === "pending") ?? [];
  const anyExample = data?.some((r) => r.isExample);

  return (
    <section
      aria-labelledby="ai-growth-title"
      className={cn("flex flex-col rounded-lg border bg-card", className)}
    >
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <span className="grid size-6 place-items-center rounded-md bg-accent text-accent-foreground">
          <Sparkles className="size-3.5" />
        </span>
        <h2 id="ai-growth-title" className="text-sm font-medium">
          Your AI Growth Partner
        </h2>
        {anyExample && <DemoBadge className="ml-auto" label="Examples" />}
      </header>

      <div className="flex-1 p-4">
        {isPending ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton className="h-3.5 w-4/5" />
                <Skeleton className="h-3 w-2/5" />
              </div>
            ))}
          </div>
        ) : error ? (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/intelligence/recommendations"
            onRetry={() => refetch()}
            className="py-6"
          />
        ) : data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No recommendations yet. They appear once there’s enough verified activity to analyse.
          </p>
        ) : (
          <>
            <p className="mb-3 text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{pending.length}</span>{" "}
              {pending.length === 1 ? "opportunity" : "opportunities"} waiting for review
            </p>
            <ul className="space-y-1">
              {data.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setOpenId(r.id)}
                    className="group flex w-full items-start gap-2 rounded-md p-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <span
                      className={cn(
                        "mt-1.5 size-1.5 shrink-0 rounded-full bg-current",
                        PRIORITY[r.priority],
                      )}
                      aria-label={`${r.priority} priority`}
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block text-sm leading-snug",
                          r.approval !== "pending" && "text-muted-foreground line-through",
                        )}
                      >
                        {r.title}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {r.evidence[0]?.label}: {r.evidence[0]?.value}
                        {r.approval !== "pending" && ` · ${r.approval}`}
                      </span>
                    </span>
                    <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <footer className="border-t px-4 py-2.5">
        <Link
          href="/dashboard/intelligence?view=opportunities"
          className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          View recommendations <ChevronRight className="size-3.5" />
        </Link>
      </footer>
      <RecommendationDialog rec={open} onOpenChange={(o) => !o && setOpenId(null)} />
    </section>
  );
}
