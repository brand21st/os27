"use client";

import { aiOptionLabels, type FlowGraph } from "@engage/flows";
import {
  ArrowLeft,
  Bell,
  Gift,
  Hash,
  Mail,
  MessageCircle,
  MessageSquare,
  Route,
  ListChecks,
  UserPen,
  Webhook,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError } from "@/lib/dashboard/api";
import { useCampaign } from "@/lib/dashboard/campaign-queries";
import {
  type JourneyDetail,
  type JourneyStatus,
  useFlowStats,
  useJourney,
  useJourneys,
} from "@/lib/dashboard/flow-journeys";
import { useCampaignFlow } from "@/lib/dashboard/flow-queries";
import { useSegments } from "@/lib/dashboard/segment-queries";
import { formatNumber, relativeTime } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { def, portsOf } from "./flow-model";

const STATUS: Record<JourneyStatus, { label: string; className: string }> = {
  active: { label: "In progress", className: "bg-sky-500/10 text-sky-700" },
  waiting: { label: "Waiting", className: "bg-violet-soft text-violet-deep" },
  completed: { label: "Completed", className: "bg-mist text-moss" },
  failed: { label: "Failed", className: "bg-destructive/10 text-destructive" },
  cancelled: { label: "Cancelled", className: "bg-muted text-muted-foreground" },
};

const FILTERS: { value: JourneyStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "waiting", label: "Waiting" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
];

const OUTCOME: Record<string, string> = {
  entered: "Entered",
  passed: "Passed",
  waiting: "Waiting",
  resumed: "Resumed",
  completed: "Completed",
  failed: "Failed",
};

const SKIP: Record<string, string> = {
  no_consent: "not sent: no consent for this channel",
  opted_out: "not sent: opted out",
  no_contact: "not sent: no contact details (or notifications off)",
  customer_inactive: "not sent: customer inactive",
};

const CHANNEL = {
  email: { label: "Email", icon: Mail },
  sms: { label: "SMS", icon: MessageSquare },
  whatsapp: { label: "WhatsApp", icon: MessageCircle },
  push: { label: "Notification", icon: Bell },
} as const;

const FALLBACK_REASON: Record<string, string> = {
  not_configured: "AI isn’t set up",
  rate_limited: "the hourly AI limit was reached",
  invalid_answer: "the AI’s answer couldn’t be used",
  error: "the AI couldn’t be reached",
  timeout: "the AI took too long",
};

/** The name the organiser gave an AI step's option ("a" is the first path or version). */
type SegmentName = (id: string) => string | undefined;

function optionName(
  graph: FlowGraph | undefined,
  nodeId: string,
  option: string,
  segmentName?: SegmentName,
) {
  const node = graph?.nodes.find((n) => n.id === nodeId);
  if (!node) return option;
  const list = aiOptionLabels(node.type, node.config, segmentName);
  return list[option.charCodeAt(0) - 97]?.label || option;
}

function AiChoiceLine({
  graph,
  nodeId,
  ai,
  segmentName,
}: {
  graph: FlowGraph | undefined;
  nodeId: string;
  ai: NonNullable<JourneyDetail["steps"][number]["ai"]>;
  segmentName: SegmentName;
}) {
  const name = optionName(graph, nodeId, ai.option, segmentName);
  return (
    <p className="mt-0.5 text-xs text-muted-foreground">
      {ai.by === "ai" ? (
        <>
          AI chose “{name}”{ai.reason ? `: ${ai.reason}` : "."}
        </>
      ) : (
        <>
          Used the fallback “{name}”
          {ai.fallbackReason ? `: ${FALLBACK_REASON[ai.fallbackReason] ?? ai.fallbackReason}` : ""}.
        </>
      )}
    </p>
  );
}

/** A step's label from the flow (the current draft), falling back to its type's title. */
export function stepName(graph: FlowGraph | undefined, nodeId: string | null, nodeType?: string) {
  if (!nodeId) return "—";
  const node = graph?.nodes.find((n) => n.id === nodeId);
  return node?.label || def(node?.type ?? nodeType ?? "")?.title || nodeId;
}

/** A path's label (e.g. "Won: Free coffee"), falling back to its id. */
function portName(graph: FlowGraph | undefined, nodeId: string, port: string) {
  const node = graph?.nodes.find((n) => n.id === nodeId);
  return (node && portsOf(node).find((p) => p.id === port)?.label) || port;
}

function StatusBadge({ status }: { status: JourneyStatus }) {
  const s = STATUS[status] ?? STATUS.active;
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", s.className)}>
      {s.label}
    </span>
  );
}

export function JourneysPage() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  const campaign = useCampaign(id);
  const flow = useCampaignFlow(id);
  const [status, setStatus] = useState<JourneyStatus | "all">("all");
  const [open, setOpen] = useState<string | null>(null);
  const published = flow.data?.publishedVersion != null;
  const stats = useFlowStats(id, published);
  const journeys = useJourneys(id, status);
  const graph = flow.data?.graph;

  const back = (
    <Link
      href={`/dashboard/campaigns/${id}/flow`}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Journey flow
    </Link>
  );

  const forbidden =
    journeys.error instanceof ApiError && journeys.error.status === 403 ? journeys.error : null;
  const items = journeys.data?.pages.flatMap((p) => p.items) ?? [];
  const j = stats.data?.journeys;

  return (
    <div className="space-y-5">
      {back}
      <div className="space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          Journeys {demo && <DemoBadge label="Demo — demo customers run through your flow" />}
        </h1>
        <p className="text-sm text-muted-foreground">
          {campaign.data?.name ?? "Campaign"} · each participant’s path through the published flow.
          Contact details and message text aren’t shown here.
        </p>
      </div>

      {flow.isPending ? (
        <Skeleton className="h-64" />
      ) : flow.error ? (
        <QueryErrorState error={flow.error} onRetry={() => flow.refetch()} className="py-16" />
      ) : !published ? (
        <StatePanel
          icon={<Workflow />}
          title="The flow isn’t published yet"
          className="py-16"
          actions={
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href={`/dashboard/campaigns/${id}/flow`} />}
            >
              Open the flow
            </Button>
          }
        >
          Journeys start when participants join after the flow is published.
        </StatePanel>
      ) : forbidden ? (
        <StatePanel icon={<Route />} title="You can’t see individual journeys" className="py-16">
          {forbidden.message} The campaign page shows the overall results.
        </StatePanel>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "Journeys", value: j?.total },
              { label: "In progress", value: j?.active },
              { label: "Completed", value: j?.completed },
              { label: "Failed", value: j?.failed },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <p className="mt-1 text-xl font-semibold tabular">
                  {s.value === undefined ? "—" : formatNumber(s.value)}
                </p>
              </div>
            ))}
          </div>

          <div className="flex rounded-md border p-0.5 w-fit" role="group" aria-label="Status">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={status === f.value}
                onClick={() => setStatus(f.value)}
                className={cn(
                  "rounded px-2.5 py-1 text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  status === f.value && "bg-muted font-medium text-foreground",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          {journeys.isPending ? (
            <Skeleton className="h-64" />
          ) : journeys.error ? (
            <QueryErrorState
              error={journeys.error}
              endpoint="GET /api/v1/campaigns/:id/flow/runs"
              onRetry={() => journeys.refetch()}
              className="py-16"
            />
          ) : items.length === 0 ? (
            <EmptyState title="No journeys here yet" className="py-16">
              {status === "all"
                ? "Journeys appear as participants join the campaign."
                : "No journeys with this status."}
            </EmptyState>
          ) : (
            <div className="rounded-lg border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Participant</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Step</TableHead>
                    <TableHead className="hidden md:table-cell">Started</TableHead>
                    <TableHead>Last activity</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <button
                          type="button"
                          className="font-medium hover:underline"
                          onClick={() => setOpen(r.id)}
                        >
                          {r.customer.label}
                        </button>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={r.status} />
                      </TableCell>
                      <TableCell className="max-w-56 truncate">
                        {stepName(graph, r.nodeId)}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">
                        {relativeTime(r.startedAt)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {relativeTime(r.updatedAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {journeys.hasNextPage && (
                <div className="border-t p-2 text-center">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={journeys.isFetchingNextPage}
                    onClick={() => void journeys.fetchNextPage()}
                  >
                    {journeys.isFetchingNextPage ? "Loading…" : "Load more"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <Sheet open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent
          side="right"
          className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
        >
          {open && <JourneySheet campaignId={id} runId={open} graph={graph} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function JourneySheet({
  campaignId,
  runId,
  graph,
}: {
  campaignId: string;
  runId: string;
  graph: FlowGraph | undefined;
}) {
  const { data, error, isPending, refetch } = useJourney(campaignId, runId);
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{data?.customer.label ?? "Journey"}</SheetTitle>
        <SheetDescription>
          {data
            ? `Flow version ${data.flowVersion} · started ${relativeTime(data.startedAt)}`
            : "Loading the journey…"}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 overflow-y-auto p-4">
        {isPending ? (
          <Skeleton className="h-64" />
        ) : error ? (
          <QueryErrorState error={error} onRetry={() => refetch()} />
        ) : (
          <JourneyBody run={data} graph={graph} />
        )}
      </div>
    </>
  );
}

function JourneyBody({ run, graph }: { run: JourneyDetail; graph: FlowGraph | undefined }) {
  const segments = useSegments("active");
  const segmentName: SegmentName = (id) => segments.data?.find((s) => s.id === id)?.name;
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 text-sm">
        <StatusBadge status={run.status} />
        <span className="text-muted-foreground">
          {run.status === "waiting" ? "Waiting at" : run.endedAt ? "Ended at" : "At"}{" "}
          <span className="text-foreground">{stepName(graph, run.nodeId)}</span>
        </span>
      </div>
      {run.lastError && (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          {run.lastError}
        </p>
      )}

      <section className="space-y-2">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Steps</h3>
        {run.steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">No steps recorded yet.</p>
        ) : (
          <ol className="space-y-1.5">
            {run.steps.map((s) => (
              <li key={s.seq} className="text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate">
                    {stepName(graph, s.nodeId, s.nodeType)}
                    {s.port && s.port !== "out" && (
                      <span className="text-muted-foreground">
                        {" "}
                        →{" "}
                        {s.ai
                          ? optionName(graph, s.nodeId, s.port, segmentName)
                          : portName(graph, s.nodeId, s.port)}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {OUTCOME[s.outcome] ?? s.outcome} · {relativeTime(s.at)}
                  </span>
                </div>
                {s.ai ? (
                  <AiChoiceLine
                    graph={graph}
                    nodeId={s.nodeId}
                    ai={s.ai}
                    segmentName={segmentName}
                  />
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      {run.messages.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Messages
          </h3>
          <ul className="space-y-1.5">
            {run.messages.map((m) => {
              const ch = CHANNEL[m.channel];
              const test = m.provider === "log" || m.provider === "demo";
              return (
                <li key={m.nodeId} className="flex items-start gap-2 text-sm">
                  <ch.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span>
                    {ch.label} from “{stepName(graph, m.nodeId)}”:{" "}
                    <span className="text-muted-foreground">
                      {m.status === "skipped"
                        ? (SKIP[m.skipReason ?? ""] ?? "not sent")
                        : m.status === "sent"
                          ? test
                            ? "recorded by the test sender (nobody received it)"
                            : "sent"
                          : m.status === "failed"
                            ? `failed after ${m.attempts} attempt(s)`
                            : "waiting to be sent"}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {run.rewards.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Rewards
          </h3>
          <ul className="space-y-1.5">
            {run.rewards.map((w) => (
              <li key={w.nodeId} className="flex items-start gap-2 text-sm">
                <Gift className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span>
                  {w.reward.name}:{" "}
                  <span className="text-muted-foreground">
                    {w.status === "unlocked"
                      ? w.claim === "redeemed"
                        ? "unlocked, redeemed"
                        : w.claim === "expired" || w.claim === "cancelled"
                          ? `unlocked, ${w.claim}`
                          : "unlocked"
                      : w.reason === "wrong_type"
                        ? "not given (the step expects another kind of reward)"
                        : `not available${w.reason ? ` (${w.reason.replaceAll("_", " ")})` : ""}`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(run.codes?.length ?? 0) > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Codes
          </h3>
          <ul className="space-y-1.5">
            {run.codes!.map((c) => (
              <li key={c.nodeId} className="flex items-center gap-2 text-sm">
                <Hash className="size-4 shrink-0 text-muted-foreground" />
                <span className="font-mono">{c.code}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(run.webhooks?.length ?? 0) > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Webhook calls
          </h3>
          <ul className="space-y-1.5">
            {run.webhooks!.map((w) => (
              <li key={w.nodeId} className="flex items-start gap-2 text-sm">
                <Webhook className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span>
                  <span className="font-mono text-xs">{w.event}</span>:{" "}
                  <span className="text-muted-foreground">
                    {w.status === "delivered"
                      ? `delivered${w.responseStatus ? ` (${w.responseStatus})` : ""}`
                      : w.status === "failed"
                        ? `failed${w.lastError ? ` (${w.lastError.replaceAll("_", " ")})` : ""}${w.responseStatus ? `, HTTP ${w.responseStatus}` : ""}`
                        : w.status === "expired"
                          ? "not sent (the journey had moved on)"
                          : "sending"}
                    {w.attempts > 1 ? ` · ${w.attempts} attempts` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(run.answers?.length ?? 0) > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Answers
          </h3>
          <ul className="space-y-2.5">
            {run.answers!.map((a) => (
              <li key={a.nodeId} className="space-y-1 text-sm">
                <p className="flex items-center gap-2 font-medium">
                  <ListChecks className="size-4 shrink-0 text-muted-foreground" />
                  {stepName(graph, a.nodeId)}
                  {a.total !== null && (
                    <span className="font-normal text-muted-foreground">
                      {` · ${a.score} of ${a.total} right (${a.port === "passed" ? "passed" : "not passed"})`}
                    </span>
                  )}
                </p>
                {a.nodeType !== "engagement.quiz" && (
                  <dl className="space-y-0.5 pl-6">
                    {a.items.map((it, i) => (
                      <div key={i} className="flex gap-2">
                        <dt className="shrink-0 text-muted-foreground">{it.question}:</dt>
                        <dd className="break-words whitespace-pre-line">{it.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(run.attributes?.length ?? 0) > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Profile fields
          </h3>
          <ul className="space-y-1.5">
            {run.attributes!.map((a) => (
              <li key={a.key} className="flex items-center gap-2 text-sm">
                <UserPen className="size-4 shrink-0 text-muted-foreground" />
                <span className="font-mono text-xs">{a.key}</span>
                <span className="truncate text-muted-foreground">{a.value}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
