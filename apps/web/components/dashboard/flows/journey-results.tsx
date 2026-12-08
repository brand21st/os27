"use client";

import type { FlowGraph } from "@engage/flows";
import { Route } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useFlowStats } from "@/lib/dashboard/flow-journeys";
import { useCampaignFlow } from "@/lib/dashboard/flow-queries";
import { formatNumber } from "@/lib/dashboard/format";
import { Panel } from "../overview/panels";
import { useWorkspace } from "../workspace-context";
import { def } from "./flow-model";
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
