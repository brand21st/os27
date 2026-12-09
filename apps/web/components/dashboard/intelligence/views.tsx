"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, Check, Minus, Plus, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { Recommendation } from "@/lib/dashboard/contracts";
import { formatDate } from "@/lib/dashboard/format";
import {
  useAnswers,
  useDecideRecommendation,
  useGrowthPlan,
  usePerformanceSummary,
  useRecommendations,
} from "@/lib/dashboard/intelligence-queries";
import { cn } from "@/lib/utils";
import { Panel } from "../analytics/shared";
import { EmptyState, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { ApprovalBadge, evidenceHref, KIND_LABEL, PRIORITY, RefChip } from "./shared";

const Loading = () => (
  <div className="space-y-3">
    <Skeleton className="h-20" />
    <Skeleton className="h-48" />
  </div>
);

/* ---------- Performance ---------- */

const TONE = {
  good: { Icon: ArrowUpRight, cls: "text-emerald-600 dark:text-emerald-400" },
  bad: { Icon: ArrowDownRight, cls: "text-red-600 dark:text-red-400" },
  neutral: { Icon: Minus, cls: "text-muted-foreground" },
};

export function PerformanceView() {
  const { demo } = useWorkspace();
  const { data, error, isPending, refetch } = usePerformanceSummary();
  if (isPending) return <Loading />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/intelligence/summary"
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  return (
    <div className="space-y-4">
      <section className="rounded-lg border bg-card p-4">
        <p className="text-xs text-muted-foreground">{data.scope}</p>
        <h2 className="mt-1 text-lg font-semibold tracking-tight">{data.headline}</h2>
        <ul className="mt-4 space-y-3">
          {data.highlights.map((h) => {
            const t = TONE[h.tone];
            return (
              <li key={h.text} className="flex gap-2.5">
                <t.Icon className={cn("mt-0.5 size-4 shrink-0", t.cls)} aria-hidden />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-sm">{h.text}</p>
                  <RefChip r={h.ref} />
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Customer behaviour">
          <ul className="space-y-4">
            {data.behaviour.map((b) => (
              <li key={b.title} className="space-y-1">
                <p className="text-sm font-medium">{b.title}</p>
                <p className="text-sm text-muted-foreground">{b.detail}</p>
                <RefChip r={b.ref} />
              </li>
            ))}
          </ul>
        </Panel>
        <Panel
          title="Campaign optimisation"
          action={
            <Link
              href={evidenceHref("campaigns", demo)}
              className="text-xs font-medium text-primary hover:underline"
            >
              {demo ? "Campaign analytics" : "Campaigns"}
            </Link>
          }
        >
          {data.campaignTips.length === 0 ? (
            <EmptyState title="No campaigns ran in the last 30 days" />
          ) : (
            <ul className="divide-y">
              {data.campaignTips.map((c) => (
                <li key={c.campaign.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                  <Link
                    href={`/dashboard/campaigns/${c.campaign.id}`}
                    className="text-sm font-medium hover:underline"
                  >
                    {c.campaign.name}
                  </Link>
                  <p className="text-sm text-muted-foreground">{c.finding}</p>
                  <p className="text-sm">{c.suggestion}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

/* ---------- Opportunities ---------- */

function DecideDialog({
  rec,
  decision,
  onClose,
}: {
  rec: Recommendation;
  decision: "approved" | "dismissed";
  onClose: () => void;
}) {
  const decide = useDecideRecommendation();
  const approve = decision === "approved";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {approve ? "Approve this recommendation?" : "Dismiss this recommendation?"}
          </DialogTitle>
          <DialogDescription>
            {approve
              ? "Approving records your decision and adds it to the growth plan. It doesn’t send anything to customers: you still build and publish the campaign yourself."
              : "It moves to History and drops out of the growth plan. You can’t undo this."}
          </DialogDescription>
        </DialogHeader>
        <p className="rounded-md border p-3 text-sm">{rec.suggestedAction}</p>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            variant={approve ? "default" : "destructive"}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ id: rec.id, decision }, { onSuccess: onClose })}
          >
            {decide.isPending ? "Saving…" : approve ? "Approve" : "Dismiss"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecommendationCard({
  r,
  onDecide,
}: {
  r: Recommendation;
  onDecide: (d: "approved" | "dismissed") => void;
}) {
  const { demo, permissions } = useWorkspace();
  const writable = useCanWrite("recommendations");
  const can =
    writable.allowed && !demo && !permissions.has("campaigns.manage")
      ? { allowed: false, reason: "Only people who can manage campaigns can decide on this." }
      : writable;
  const p = PRIORITY[r.priority];
  return (
    <li className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded bg-muted px-1.5 py-0.5 font-medium">{KIND_LABEL[r.kind]}</span>
        <span className={p.tone}>{p.label}</span>
        {r.origin === "assistant" && (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Sparkles className="size-3" /> From a question
          </span>
        )}
        <span className="ml-auto">
          <ApprovalBadge approval={r.approval} />
        </span>
      </div>
      <h3 className="font-medium leading-snug">{r.title}</h3>
      {r.evidence.length > 0 && (
        <dl className="grid gap-2 sm:grid-cols-2">
          {r.evidence.map((e) => (
            <div key={e.label} className="rounded-md border px-2.5 py-1.5">
              <dt className="text-xs text-muted-foreground">{e.label}</dt>
              <dd className="font-semibold tabular-nums">{e.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="space-y-1 text-sm">
        <p>
          <span className="text-muted-foreground">Goal: </span>
          {r.objective}
        </p>
        <p>
          <span className="text-muted-foreground">Suggested: </span>
          {r.suggestedAction}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        Figures from {formatDate(r.analysisPeriod.from)} – {formatDate(r.analysisPeriod.to)}.{" "}
        {r.section && (
          <Link
            href={evidenceHref(r.section, demo)}
            className="font-medium text-primary hover:underline"
          >
            {demo ? "Check them in Analytics" : "See where they come from"}
          </Link>
        )}
      </p>
      <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-3">
        {r.approval === "pending" ? (
          <>
            <Button
              size="sm"
              disabled={!can.allowed}
              title={can.reason}
              onClick={() => onDecide("approved")}
            >
              <Check /> Approve
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!can.allowed}
              title={can.reason}
              onClick={() => onDecide("dismissed")}
            >
              <X /> Dismiss
            </Button>
          </>
        ) : r.approval === "approved" ? (
          <>
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href="/dashboard/campaigns/create" />}
            >
              <Plus /> Build the campaign
            </Button>
            {r.decision && (
              <span className="text-xs text-muted-foreground">
                Approved by {r.decision.by} on {formatDate(r.decision.at)}
              </span>
            )}
          </>
        ) : (
          r.decision && (
            <span className="text-xs text-muted-foreground">
              Dismissed by {r.decision.by} on {formatDate(r.decision.at)}
            </span>
          )
        )}
      </div>
    </li>
  );
}

type RecFilter = Recommendation["approval"] | "all";

export function OpportunitiesView() {
  const { data, error, isPending, refetch } = useRecommendations();
  const [filter, setFilter] = useState<RecFilter>("pending");
  const [deciding, setDeciding] = useState<{
    rec: Recommendation;
    d: "approved" | "dismissed";
  } | null>(null);
  if (isPending) return <Loading />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/intelligence/recommendations"
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  const count = (a: RecFilter) => data.filter((r) => a === "all" || r.approval === a).length;
  const shown = data.filter((r) => filter === "all" || r.approval === filter);
  return (
    <div className="space-y-4">
      <Tabs value={filter} onValueChange={(v) => setFilter(v as RecFilter)}>
        <TabsList>
          {(
            [
              ["pending", "Waiting"],
              ["approved", "Approved"],
              ["dismissed", "Dismissed"],
              ["all", "All"],
            ] as const
          ).map(([v, l]) => (
            <TabsTrigger key={v} value={v}>
              {l} <span className="ml-1 text-muted-foreground tabular-nums">{count(v)}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={filter === "pending" ? "Nothing waiting for a decision" : "Nothing here"}
          actions={
            <Link
              href="/dashboard/intelligence"
              className="text-sm font-medium text-primary hover:underline"
            >
              Ask the assistant
            </Link>
          }
        >
          New opportunities appear as the figures change, or when you send an assistant suggestion
          for approval.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {shown.map((r) => (
            <RecommendationCard key={r.id} r={r} onDecide={(d) => setDeciding({ rec: r, d })} />
          ))}
        </ul>
      )}
      {deciding && (
        <DecideDialog rec={deciding.rec} decision={deciding.d} onClose={() => setDeciding(null)} />
      )}
    </div>
  );
}

/* ---------- Growth plan ---------- */

const HORIZON = {
  "30": { title: "Next 30 days", note: "Quick wins" },
  "60": { title: "30–60 days", note: "Improve what’s running" },
  "90": { title: "60–90 days", note: "Longer bets" },
} as const;

export function GrowthPlanView() {
  const plan = useGrowthPlan();
  const recs = useRecommendations();
  if (plan.isPending || recs.isPending) return <Loading />;
  const error = plan.error ?? recs.error;
  if (error || !plan.data || !recs.data)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/intelligence/growth-plan"
        onRetry={() => {
          plan.refetch();
          recs.refetch();
        }}
        className="py-16"
      />
    );
  if (plan.data.length === 0)
    return (
      <EmptyState className="py-16" title="No plan yet">
        The plan is built from recommendations you haven’t dismissed. None are open right now.
      </EmptyState>
    );
  const recById = new Map(recs.data.map((r) => [r.id, r]));
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Built from the recommendations you haven’t dismissed. Targets are suggestions to aim for,
        not forecasts. Approved items are in the plan; the rest are waiting for your decision.
      </p>
      <div className="grid gap-4 lg:grid-cols-3">
        {(["30", "60", "90"] as const).map((h) => {
          const goals = plan.data.filter((g) => g.horizon === h);
          return (
            <section key={h} className="flex flex-col rounded-lg border bg-card">
              <header className="border-b px-4 py-3">
                <h2 className="text-sm font-medium">{HORIZON[h].title}</h2>
                <p className="text-xs text-muted-foreground">{HORIZON[h].note}</p>
              </header>
              {goals.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">Nothing planned here.</p>
              ) : (
                <ul className="divide-y">
                  {goals.map((g) => {
                    const r = recById.get(g.recommendationIds[0]);
                    return (
                      <li key={g.id} className="space-y-2 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-medium">{g.objective}</p>
                          {r && <ApprovalBadge approval={r.approval} />}
                        </div>
                        <dl className="grid grid-cols-2 gap-2 text-sm">
                          <div className="col-span-2 text-xs text-muted-foreground">{g.metric}</div>
                          <div className="rounded-md border px-2 py-1">
                            <dt className="text-xs text-muted-foreground">Now</dt>
                            <dd className="font-semibold tabular-nums">{g.baseline}</dd>
                          </div>
                          <div className="rounded-md border border-dashed px-2 py-1">
                            <dt className="text-xs text-muted-foreground">Suggested target</dt>
                            <dd className="font-semibold tabular-nums">{g.target}</dd>
                          </div>
                        </dl>
                        {r && <p className="text-xs text-muted-foreground">{r.suggestedAction}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- History ---------- */

export function HistoryView() {
  const recs = useRecommendations();
  const answers = useAnswers();
  if (recs.isPending || answers.isPending) return <Loading />;
  const error = recs.error ?? answers.error;
  if (error || !recs.data || !answers.data)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/intelligence/recommendations"
        onRetry={() => {
          recs.refetch();
          answers.refetch();
        }}
        className="py-16"
      />
    );
  const decided = recs.data
    .filter((r) => r.decision)
    .sort((a, b) => (b.decision!.at > a.decision!.at ? 1 : -1));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Decisions">
        {decided.length === 0 ? (
          <EmptyState title="No decisions yet">
            Approve or dismiss a recommendation in Opportunities and it’s recorded here.
          </EmptyState>
        ) : (
          <ul className="divide-y">
            {decided.map((r) => (
              <li key={r.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm">{r.title}</p>
                  <ApprovalBadge approval={r.approval} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {r.decision!.by} · {formatDate(r.decision!.at)} · {KIND_LABEL[r.kind]}
                  {r.origin === "assistant" ? " · from a question" : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Questions asked">
        {answers.data.length === 0 ? (
          <EmptyState title="No questions yet">Questions asked in Ask appear here.</EmptyState>
        ) : (
          <ul className="divide-y">
            {answers.data.map((a) => (
              <li key={a.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <p className="text-sm">{a.question}</p>
                <p className="text-xs text-muted-foreground">
                  {formatDate(a.askedAt)} · {a.scope}
                  {a.unanswered
                    ? " · couldn’t answer"
                    : ` · ${a.references.length} figure${a.references.length === 1 ? "" : "s"} cited`}
                  {a.recommendationId
                    ? a.alreadyOpen
                      ? " · matched an open recommendation"
                      : " · sent for approval"
                    : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <p className="text-xs text-muted-foreground lg:col-span-2">
        Every decision is also written to the{" "}
        <Link
          href="/dashboard/settings/audit-log"
          className="font-medium text-primary hover:underline"
        >
          audit log
        </Link>
        .
      </p>
    </div>
  );
}
