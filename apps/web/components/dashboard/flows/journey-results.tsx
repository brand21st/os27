"use client";

import {
  AI_STEP_TYPES,
  aiOptionLabels,
  compareVariants,
  type FlowGraph,
  VARIANT_IDS,
} from "@engage/flows";
import { Route } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useFlowSegmentStats, useFlowStats } from "@/lib/dashboard/flow-journeys";
import {
  type AiOptionCounts,
  useCampaignFlow,
  type VariantCounts,
} from "@/lib/dashboard/flow-queries";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/dashboard/format";
import { useSegments } from "@/lib/dashboard/segment-queries";
import { Panel } from "../overview/panels";
import { useWorkspace } from "../workspace-context";
import { def } from "./flow-model";
import { FormResults } from "./form-results";
import { stepName } from "./journeys-page";

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

/** Nodes breadth-first from the trigger; anything unreachable goes last. */
function flowOrder(graph: FlowGraph) {
  const start = graph.nodes.find((n) => def(n.type)?.category === "trigger");
  const seen = new Set<string>();
  const queue = start ? [start.id] : [];
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of graph.edges) if (e.source === id && !seen.has(e.target)) queue.push(e.target);
  }
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  return [
    ...[...seen].map((id) => byId.get(id)).filter((n) => n !== undefined),
    ...graph.nodes.filter((n) => !seen.has(n.id)),
  ];
}

/**
 * Aggregate results of the campaign's journey flow: how many reached each step, messages and
 * rewards per step. Counts only, so sponsors can see it too. Hidden until a flow is published.
 */
export function JourneyResults({ campaignId }: { campaignId: string }) {
  const { demo, permissions } = useWorkspace();
  const flow = useCampaignFlow(campaignId);
  const published = flow.data?.publishedVersion != null;
  const stats = useFlowStats(campaignId, published);

  if (flow.isPending || (published && stats.isPending)) return <Skeleton className="h-40" />;
  // No flow access, nothing published, or results not visible to this role: show nothing.
  if (!published || flow.error) return null;
  if (stats.error) {
    if (stats.error instanceof ApiError && stats.error.status === 403) return null;
    return (
      <Panel title="Journey results">
        <p className="text-sm text-muted-foreground">Couldn’t load the journey results.</p>
      </Panel>
    );
  }

  const s = stats.data!;
  const graph = flow.data!.graph;
  const total = s.journeys.total;
  const seesJourneys =
    demo || permissions.has("campaigns.manage") || permissions.has("analytics.read");
  // Steps in flow order (breadth-first from the trigger), skipping the trigger and ends.
  const steps = flowOrder(graph)
    .filter((n) => {
      const d = def(n.type);
      return d?.category !== "trigger" && !(d?.availability === "live" && d.terminal);
    })
    .map((n) => {
      const c = s.nodes[n.id];
      return {
        id: n.id,
        name: stepName(graph, n.id),
        reached: c ? c.passed + c.completed + c.waiting + c.failed : 0,
        waiting: c?.waiting ?? 0,
        messages: s.messages[n.id],
        rewards: s.rewards[n.id],
        codes: s.codes?.[n.id],
        webhooks: s.webhooks?.[n.id],
        answered: s.forms?.[n.id]?.responses,
        played: s.games?.[n.id]?.plays,
      };
    });
  const testOnly = Object.values(s.messages).reduce((a, m) => a + m.testOnly, 0);
  const sent = Object.values(s.messages).reduce((a, m) => a + m.sent, 0);
  const notSent = Object.values(s.messages).reduce((a, m) => a + m.skipped + m.failed, 0);
  const unlocked = Object.values(s.rewards).reduce((a, r) => a + r.unlocked, 0);

  return (
    <Panel
      title="Journey results"
      action={
        seesJourneys ? (
          <Button
            size="sm"
            variant="ghost"
            nativeButton={false}
            render={<Link href={`/dashboard/campaigns/${campaignId}/flow/journeys`} />}
          >
            <Route /> Journeys
          </Button>
        ) : undefined
      }
    >
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Journeys", value: total },
          { label: "Completed", value: s.journeys.completed, of: total },
          {
            label: "Messages sent",
            value: sent,
            note: notSent ? `${notSent} not sent` : undefined,
          },
          { label: "Rewards unlocked", value: unlocked },
        ].map((x) => (
          <div key={x.label}>
            <dt className="text-xs text-muted-foreground">{x.label}</dt>
            <dd className="text-lg font-semibold tabular">
              {formatNumber(x.value)}
              {x.of !== undefined && x.of > 0 && (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  {pct(x.value, x.of)}%
                </span>
              )}
            </dd>
            {x.note && <p className="text-xs text-muted-foreground">{x.note}</p>}
          </div>
        ))}
      </dl>

      {total === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No journeys yet. They start as participants join.
        </p>
      ) : (
        <ul className="mt-4 space-y-2.5" aria-label="Participants reaching each step">
          {steps.map((st) => (
            <li key={st.id} className="space-y-1">
              <div className="flex justify-between gap-2 text-sm">
                <span className="truncate">{st.name}</span>
                <span className="shrink-0 tabular text-muted-foreground">
                  <span className="font-medium text-foreground">{formatNumber(st.reached)}</span>
                  {st.waiting > 0 && ` · ${st.waiting} waiting`}
                  {st.messages && ` · ${st.messages.sent} sent`}
                  {st.rewards && ` · ${st.rewards.unlocked} unlocked`}
                  {st.rewards?.redeemed ? ` · ${st.rewards.redeemed} redeemed` : ""}
                  {st.codes ? ` · ${st.codes} codes` : ""}
                  {st.answered ? ` · ${st.answered} answered` : ""}
                  {st.played ? ` · ${st.played} played` : ""}
                  {st.webhooks &&
                    ` · ${st.webhooks.delivered} delivered${st.webhooks.failed ? `, ${st.webhooks.failed} failed` : ""}${st.webhooks.pending ? `, ${st.webhooks.pending} sending` : ""}`}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-[var(--chart-1)]"
                  style={{ width: `${pct(st.reached, total)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      {(s.revenue?.length ?? 0) > 0 && (
        <div className="mt-4 rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">
            Revenue recorded by the journey (measured)
          </p>
          <ul className="mt-1 space-y-0.5">
            {s.revenue!.map((r) => (
              <li key={r.currency} className="text-sm">
                <span className="font-semibold tabular">{formatMoney(r.amount, r.currency)}</span>
                <span className="text-muted-foreground">
                  {` from ${formatNumber(r.journeys)} ${r.journeys === 1 ? "journey" : "journeys"}`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Amounts your till reported, or fixed amounts set on Track revenue steps. Currencies
            aren’t converted.
          </p>
        </div>
      )}
      {(s.engagement?.length ?? 0) > 0 && (
        <div className="mt-4 rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Engagement recorded by the journey</p>
          <ul className="mt-1 space-y-0.5">
            {s.engagement!.map((e) => (
              <li key={e.name} className="flex justify-between gap-2 text-sm">
                <span className="truncate">{e.name}</span>
                <span className="shrink-0 tabular">
                  <span className="font-semibold">{formatNumber(e.journeys)}</span>
                  <span className="text-muted-foreground">
                    {` ${e.journeys === 1 ? "journey" : "journeys"} · ${pct(e.journeys, total)}%`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <FormResults
        campaignId={campaignId}
        graph={graph}
        forms={s.forms ?? {}}
        linkClicks={s.linkClicks}
        games={s.games ?? {}}
        locations={s.locations ?? {}}
        otp={s.otp ?? {}}
        contests={s.contests ?? {}}
        referrals={s.referrals ?? {}}
        canJudge={seesJourneys}
      />
      {total > 0 && <AbTests graph={graph} variants={s.variants ?? {}} />}
      {total > 0 && <AiSteps graph={graph} ai={s.ai ?? {}} />}
      {total > 0 && <BySegment campaignId={campaignId} />}
      <p className="mt-3 text-xs text-muted-foreground">
        {demo
          ? "Demo: demo customers run through your published flow. Nothing is sent."
          : testOnly > 0
            ? `Counts only. ${formatNumber(testOnly)} message(s) went to the test sender: recorded in the log, nobody received them.`
            : "Counts only: no names or contact details."}
      </p>
    </Panel>
  );
}

function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

const CONFIDENCE_LABEL = {
  insufficient: "Not enough data",
  low: "Could be chance",
  medium: "Probably real",
  high: "Very likely real",
} as const;

/** Each A/B test step: completion per variant and how sure the difference is. */
function AbTests({
  graph,
  variants,
}: {
  graph: FlowGraph;
  variants: Record<string, Record<string, VariantCounts>>;
}) {
  const tests = graph.nodes
    .filter((n) => n.type === "analytics.ab_test")
    .map((n) => {
      const labels = (n.config.variants as { label: string }[] | undefined) ?? [];
      const counts = variants[n.id] ?? {};
      return {
        id: n.id,
        name:
          n.label || (typeof n.config.name === "string" && n.config.name) || stepName(graph, n.id),
        cmp: compareVariants(
          labels.map((v, i) => {
            const id = VARIANT_IDS[i]!;
            return {
              id,
              label: v.label,
              entered: counts[id]?.entered ?? 0,
              converted: counts[id]?.completed ?? 0,
            };
          }),
        ),
      };
    });
  if (tests.length === 0) return null;
  return (
    <section className="mt-5 space-y-3" aria-label="A/B tests">
      <h3 className="text-sm font-medium">A/B tests</h3>
      {tests.map((t) => (
        <div key={t.id} className="rounded-lg border p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-medium">{t.name}</p>
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[11px]",
                t.cmp.confidence === "high" || t.cmp.confidence === "medium"
                  ? "bg-emerald-500/10 text-emerald-700"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {CONFIDENCE_LABEL[t.cmp.confidence]}
            </span>
          </div>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="font-normal">Variant</th>
                <th className="text-right font-normal">Journeys</th>
                <th className="text-right font-normal">Completed</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {t.cmp.variants.map((v, i) => (
                <tr key={v.id}>
                  <td className="py-0.5">
                    {v.label}
                    {i === 0 && <span className="ml-1 text-xs text-muted-foreground">control</span>}
                    {t.cmp.leaderId === v.id && t.cmp.confidence !== "low" && (
                      <span className="ml-1 text-xs text-emerald-700">ahead</span>
                    )}
                  </td>
                  <td className="text-right">{formatNumber(v.entered)}</td>
                  <td className="text-right">
                    {formatNumber(v.converted)}{" "}
                    <span className="text-xs text-muted-foreground">
                      {pct(v.converted, v.entered)}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">{t.cmp.message}</p>
        </div>
      ))}
    </section>
  );
}

/** Each AI step: how often each approved option was taken, and how often the fallback was used. */
function AiSteps({
  graph,
  ai,
}: {
  graph: FlowGraph;
  ai: Record<string, Record<string, AiOptionCounts>>;
}) {
  const segments = useSegments("active");
  const steps = graph.nodes
    .filter((n) => (AI_STEP_TYPES as readonly string[]).includes(n.type))
    .map((n) => {
      const list = aiOptionLabels(
        n.type,
        n.config,
        (id) => segments.data?.find((s) => s.id === id)?.name,
      );
      const counts = ai[n.id] ?? {};
      const rows = list.map((o, i) => {
        const c = counts[VARIANT_IDS[i]!];
        return {
          id: VARIANT_IDS[i]!,
          label: o.label,
          entered: c?.entered ?? 0,
          completed: c?.completed ?? 0,
          byAi: c?.byAi ?? 0,
        };
      });
      const entered = rows.reduce((a, r) => a + r.entered, 0);
      const byAi = rows.reduce((a, r) => a + r.byAi, 0);
      return { id: n.id, name: stepName(graph, n.id), rows, entered, fallbacks: entered - byAi };
    });
  if (steps.length === 0) return null;
  return (
    <section className="mt-5 space-y-3" aria-label="AI steps">
      <h3 className="text-sm font-medium">AI steps</h3>
      {steps.map((t) => (
        <div key={t.id} className="rounded-lg border p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-medium">{t.name}</p>
            {t.entered > 0 ? (
              <span className="shrink-0 text-[11px] text-muted-foreground">
                Fallback used {formatNumber(t.fallbacks)} of {formatNumber(t.entered)}
              </span>
            ) : null}
          </div>
          {t.entered === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">No journeys have reached it yet.</p>
          ) : (
            <table className="mt-2 w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="font-normal">Option</th>
                  <th className="text-right font-normal">Journeys</th>
                  <th className="text-right font-normal">Completed</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {t.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-0.5">{r.label}</td>
                    <td className="text-right">{formatNumber(r.entered)}</td>
                    <td className="text-right">
                      {formatNumber(r.completed)}{" "}
                      <span className="text-xs text-muted-foreground">
                        {pct(r.completed, r.entered)}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            The AI picks between the options you wrote; open a journey to see its reason.
          </p>
        </div>
      ))}
    </section>
  );
}

/** Completion per customer segment; small groups are hidden so nobody can be singled out. */
function BySegment({ campaignId }: { campaignId: string }) {
  const seg = useFlowSegmentStats(campaignId, true);
  const items = seg.data?.items ?? [];
  if (seg.isPending || seg.isError || items.length === 0) return null;
  return (
    <section className="mt-5 space-y-2" aria-label="Results by segment">
      <h3 className="text-sm font-medium">By customer segment</h3>
      <ul className="space-y-1.5 text-sm">
        {items.map((s) => (
          <li key={s.segmentId} className="flex justify-between gap-2">
            <span className="truncate">{s.name}</span>
            <span className="shrink-0 tabular text-muted-foreground">
              {s.suppressed ? (
                `Fewer than ${seg.data!.minGroup} journeys`
              ) : (
                <>
                  <span className="font-medium text-foreground">
                    {pct(s.completed!, s.journeys!)}%
                  </span>{" "}
                  completed of {formatNumber(s.journeys!)}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-muted-foreground">
        Membership as of now. A customer can be in several segments.
      </p>
    </section>
  );
}
