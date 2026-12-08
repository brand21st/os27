"use client";

import { Lightbulb, Loader2, Sparkles, Wand2, X } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import {
  type Recommendation,
  useDecideRecommendation,
  useGenerateRecommendations,
  useRecommendations,
} from "@/lib/dashboard/recommendation-queries";
import { cn } from "@/lib/utils";
import { Panel } from "../overview/panels";
import { useWorkspace } from "../workspace-context";
import { aiErrorMessage } from "./ai-shared";

const KIND: Record<Recommendation["kind"], string> = {
  drop_off: "Drop-off",
  step: "Step",
  message: "Message",
  reward: "Reward",
  segment: "Segment",
  ab_test: "A/B test",
  location: "Location",
  retention: "Retention",
};

const CONFIDENCE: Record<Recommendation["confidence"], { label: string; className: string }> = {
  low: { label: "Low confidence", className: "bg-muted text-muted-foreground" },
  medium: { label: "Medium confidence", className: "bg-amber-500/10 text-amber-800" },
  high: { label: "High confidence", className: "bg-emerald-500/10 text-emerald-700" },
};

/**
 * AI suggestions based on this campaign's real, aggregate journey results. Nothing changes until
 * someone applies one: that opens the flow editor's assistant with the change, the organiser
 * reviews the diff and it is saved as a draft. Publishing stays a separate step.
 */
export function RecommendationsPanel({ campaignId }: { campaignId: string }) {
  const { demo } = useWorkspace();
  const list = useRecommendations(campaignId);
  const generate = useGenerateRecommendations(campaignId);
  const decide = useDecideRecommendation(campaignId);

  if (demo) return null;
  if (list.isPending && list.fetchStatus !== "idle") return <Skeleton className="h-32" />;
  // No access (403), not loaded or not applicable: show nothing.
  if (!list.data) return null;
  const { available, canGenerate } = list.data;
  const open = list.data.recommendations.filter((r) => r.status === "open");
  const decided = list.data.recommendations.filter((r) => r.status !== "open").slice(0, 5);

  return (
    <Panel
      title="AI recommendations"
      action={
        canGenerate ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={!available || generate.isPending}
            title={
              available
                ? "Analyse the live flow's results"
                : "AI isn’t set up for this workspace yet."
            }
            onClick={() => generate.mutate()}
          >
            {generate.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {open.length ? "Refresh" : "Analyse results"}
          </Button>
        ) : undefined
      }
    >
      {generate.isError ? (
        <p className="mb-3 text-sm text-destructive" role="alert">
          {generate.error instanceof ApiError &&
          (generate.error.code === "FLOW_NO_RESULTS" ||
            generate.error.code === "FLOW_NOT_PUBLISHED")
            ? generate.error.message
            : aiErrorMessage(generate.error)}
        </p>
      ) : null}

      {open.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {!available
            ? "AI isn’t set up for this workspace yet."
            : generate.isSuccess
              ? "Nothing stands out in the results right now."
              : "Analyse the published flow’s results to get suggestions for drop-off points, messages, rewards, segments and A/B tests."}
        </p>
      ) : (
        <ul className="space-y-3">
          {open.map((r) => (
            <li key={r.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Lightbulb className="size-4 text-violet" aria-hidden />
                <p className="flex-1 text-sm font-medium">{r.title}</p>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">
                  {KIND[r.kind]}
                </span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px]",
                    CONFIDENCE[r.confidence].className,
                  )}
                >
                  {CONFIDENCE[r.confidence].label}
                </span>
              </div>
              <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Evidence">
                {r.evidence.map((e) => (
                  <li key={e.key} className="rounded-md bg-muted/70 px-2 py-0.5 text-[11px]">
                    {e.label}:{" "}
                    <span className="font-semibold tabular">
                      {typeof e.value === "number" ? formatNumber(e.value) : e.value}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm">{r.action}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                <span className="font-medium">Possible benefit (an estimate, not a promise):</span>{" "}
                {r.expectedBenefit}
              </p>
              {canGenerate ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.changeInstruction ? (
                    <Button
                      size="sm"
                      variant="outline"
                      nativeButton={false}
                      render={
                        <Link
                          href={`/dashboard/campaigns/${campaignId}/flow?recommendation=${r.id}`}
                        />
                      }
                    >
                      <Wand2 /> Apply in the flow editor
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: r.id, decision: "dismissed" })}
                  >
                    <X /> Dismiss
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {decided.length > 0 ? (
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer">Recent decisions</summary>
          <ul className="mt-1 space-y-0.5">
            {decided.map((r) => (
              <li key={r.id}>
                {r.status === "applied" ? "Applied" : "Dismissed"}: {r.title}
                {r.decidedAt ? ` · ${formatDate(r.decidedAt)}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="mt-3 text-[11px] text-muted-foreground">
        Based on aggregate counts only; no customer data is sent to the AI. Applying a suggestion
        creates a draft change you review; publishing stays a separate step.
        {open[0]?.model ? ` Model: ${open[0].model}.` : ""}
      </p>
    </Panel>
  );
}
