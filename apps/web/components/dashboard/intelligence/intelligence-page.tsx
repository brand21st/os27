"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Info } from "lucide-react";
import { useRecommendations } from "@/lib/dashboard/intelligence-queries";
import { cn } from "@/lib/utils";
import { DemoBadge, PageHeader } from "../states";
import { useWorkspace } from "../workspace-context";
import { AskView } from "./ask";
import { GrowthPlanView, HistoryView, OpportunitiesView, PerformanceView } from "./views";

const VIEWS = [
  {
    id: "ask",
    label: "Ask",
    description: "Ask questions about your business. Every answer cites the figures it uses.",
  },
  {
    id: "performance",
    label: "Performance",
    description:
      "How the last 30 days went, what customers do, and how each campaign could improve.",
  },
  {
    id: "opportunities",
    label: "Opportunities",
    description:
      "Recommended campaigns and fixes. Nothing runs until you approve it and publish a campaign.",
  },
  {
    id: "plan",
    label: "Growth plan",
    description: "A 90-day plan built from the recommendations you haven’t dismissed.",
  },
  { id: "history", label: "History", description: "Every decision and question, newest first." },
] as const;
type View = (typeof VIEWS)[number]["id"];

const isView = (v: string | null): v is View => VIEWS.some((x) => x.id === v);

export function IntelligencePage() {
  const { demo } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("view");
  const view: View = isView(raw) ? raw : "ask";
  const recs = useRecommendations();
  const waiting = recs.data?.filter((r) => r.approval === "pending").length ?? 0;
  const meta = VIEWS.find((v) => v.id === view)!;

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">AI Intelligence {demo && <DemoBadge />}</span>
        }
        description={meta.description}
      />
      {demo && (
        <p className="flex gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-px size-3.5 shrink-0" />
          In demo mode no AI model runs. Answers and recommendations are put together by fixed rules
          from the demo figures, so every number they cite matches Analytics, Campaigns and
          Customers.
        </p>
      )}
      {!demo && (
        <p className="flex gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-px size-3.5 shrink-0" />
          Answers and recommendations come from your organisation’s counts for the last 30 days,
          never from individual customers. When AI is set up it words the answers; anything that
          cites a figure it wasn’t given is replaced by the standard wording.
        </p>
      )}
      <nav
        aria-label="AI Intelligence"
        className="-mb-px flex gap-1 overflow-x-auto border-b [scrollbar-width:none]"
      >
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-current={v.id === view ? "page" : undefined}
            onClick={() =>
              router.replace(v.id === "ask" ? pathname : `${pathname}?view=${v.id}`, {
                scroll: false,
              })
            }
            className={cn(
              "flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
              v.id === view
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {v.label}
            {v.id === "opportunities" && waiting > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-[11px] font-medium text-primary-foreground tabular-nums">
                {waiting}
              </span>
            )}
          </button>
        ))}
      </nav>
      {view === "ask" ? (
        <AskView />
      ) : view === "performance" ? (
        <PerformanceView />
      ) : view === "opportunities" ? (
        <OpportunitiesView />
      ) : view === "plan" ? (
        <GrowthPlanView />
      ) : (
        <HistoryView />
      )}
    </div>
  );
}
