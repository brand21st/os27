"use client";

import { type FlowGraph, isFormStep, isGameStep } from "@engage/flows";
import type { FormCounts, GameCounts } from "@/lib/dashboard/flow-queries";
import { formatNumber } from "@/lib/dashboard/format";
import { stepName } from "./journeys-page";

// Phase 11: answers to form steps, as counts. Only closed answers (choices, yes / no,
// ratings, quiz right or wrong) are counted; free-text answers are only in a journey's detail.

const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

interface Row {
  label: string;
  /** Option counts, or a rating average, or quiz right answers. */
  options?: { label: string; n: number }[];
  average?: number;
  right?: number;
}

function rowsFor(node: FlowGraph["nodes"][number], counts: FormCounts): Row[] {
  const c = node.config;
  const tally = counts.tally ?? {};
  const n = (q: string, v: string) => tally[`${q}=${v}`] ?? 0;
  if (node.type === "engagement.quiz") {
    const qs = Array.isArray(c.questions) ? (c.questions as { id: string; label: string }[]) : [];
    return qs.map((q) => ({ label: q.label, right: n(q.id, "right") }));
  }
  if (node.type === "engagement.poll") {
    const options = Array.isArray(c.options) ? (c.options as string[]) : [];
    return [
      {
        label: String(c.question ?? ""),
        options: options.map((o) => ({ label: o, n: n("answer", o) })),
      },
    ];
  }
  const qs = Array.isArray(c.questions)
    ? (c.questions as { id: string; label: string; kind: string; options: string[] }[])
    : [];
  return qs.flatMap((q): Row[] => {
    if (q.kind === "choice" || q.kind === "multi") {
      return [{ label: q.label, options: q.options.map((o) => ({ label: o, n: n(q.id, o) })) }];
    }
    if (q.kind === "yes_no") {
      return [
        {
          label: q.label,
          options: [
            { label: "Yes", n: n(q.id, "yes") },
            { label: "No", n: n(q.id, "no") },
          ],
        },
      ];
    }
    if (q.kind === "rating") {
      const votes = [1, 2, 3, 4, 5].map((r) => n(q.id, String(r)));
      const total = votes.reduce((a, v) => a + v, 0);
      return total
        ? [{ label: q.label, average: votes.reduce((a, v, i) => a + v * (i + 1), 0) / total }]
        : [];
    }
    return [];
  });
}

export function FormResults({
  graph,
  forms,
  linkClicks,
  games = {},
  locations = {},
}: {
  graph: FlowGraph;
  forms: Record<string, FormCounts>;
  linkClicks?: number;
  /** Phase 12: plays per game step and location checks per step. */
  games?: Record<string, GameCounts>;
  locations?: Record<string, { near: number; far: number }>;
}) {
  const nodes = graph.nodes.filter((n) => isFormStep(n.type) && (forms[n.id]?.responses ?? 0) > 0);
  const gameNodes = graph.nodes.filter((n) => isGameStep(n.type) && (games[n.id]?.plays ?? 0) > 0);
  const checkNodes = graph.nodes.filter(
    (n) =>
      n.type === "condition.location" &&
      (locations[n.id]?.near ?? 0) + (locations[n.id]?.far ?? 0) > 0,
  );
  if (!nodes.length && !linkClicks && !gameNodes.length && !checkNodes.length) return null;
  return (
    <div className="mt-4 space-y-3 rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">Answers</p>
      {linkClicks ? (
        <p className="text-sm">
          <span className="font-semibold tabular">{formatNumber(linkClicks)}</span>{" "}
          <span className="text-muted-foreground">
            {linkClicks === 1 ? "journey" : "journeys"} started from the tracked link
          </span>
        </p>
      ) : null}
      {nodes.map((node) => {
        const counts = forms[node.id]!;
        const rows = rowsFor(node, counts);
        const quiz = node.type === "engagement.quiz";
        return (
          <section
            key={node.id}
            className="space-y-1.5"
            aria-label={`Answers to ${stepName(graph, node.id)}`}
          >
            <p className="flex justify-between gap-2 text-sm">
              <span className="truncate font-medium">{stepName(graph, node.id)}</span>
              <span className="shrink-0 tabular text-muted-foreground">
                {formatNumber(counts.responses)} answered
                {quiz &&
                  ` · ${pct(counts.passed, counts.responses)}% passed · average ${counts.avgScore ?? 0}`}
              </span>
            </p>
            {rows.map((r, i) => (
              <div key={i} className="space-y-1 pl-2">
                <p className="truncate text-xs text-muted-foreground">{r.label}</p>
                {r.right !== undefined && <Bar label="Right" n={r.right} of={counts.responses} />}
                {r.average !== undefined && (
                  <p className="text-xs">
                    Average <span className="font-semibold tabular">{r.average.toFixed(1)}</span> /
                    5
                  </p>
                )}
                {r.options?.map((o) => (
                  <Bar key={o.label} label={o.label} n={o.n} of={counts.responses} />
                ))}
              </div>
            ))}
          </section>
        );
      })}
      {gameNodes.map((node) => {
        const counts = games[node.id]!;
        const prizes = Array.isArray(node.config.prizes)
          ? (node.config.prizes as { id: string; label: string; stock: number }[])
          : [];
        const won = counts.plays - counts.lost;
        return (
          <section
            key={node.id}
            className="space-y-1.5"
            aria-label={`Plays of ${stepName(graph, node.id)}`}
          >
            <p className="flex justify-between gap-2 text-sm">
              <span className="truncate font-medium">{stepName(graph, node.id)}</span>
              <span className="shrink-0 tabular text-muted-foreground">
                {formatNumber(counts.plays)} played · {pct(won, counts.plays)}% won
              </span>
            </p>
            <div className="space-y-1 pl-2">
              {prizes.map((p) => {
                const n = counts.prizes[p.id] ?? 0;
                return (
                  <div key={p.id}>
                    <Bar label={p.label} n={n} of={counts.plays} />
                    {p.stock > 0 && (
                      <p className="pl-30 text-[11px] text-muted-foreground">
                        {formatNumber(Math.max(p.stock - n, 0))} of {formatNumber(p.stock)} left
                      </p>
                    )}
                  </div>
                );
              })}
              <Bar label="No prize" n={counts.lost} of={counts.plays} />
            </div>
          </section>
        );
      })}
      {checkNodes.map((node) => {
        const c = locations[node.id]!;
        return (
          <section
            key={node.id}
            className="space-y-1.5"
            aria-label={`Location checks of ${stepName(graph, node.id)}`}
          >
            <p className="flex justify-between gap-2 text-sm">
              <span className="truncate font-medium">{stepName(graph, node.id)}</span>
              <span className="shrink-0 tabular text-muted-foreground">
                {formatNumber(c.near + c.far)} checked
              </span>
            </p>
            <div className="space-y-1 pl-2">
              <Bar label="Nearby" n={c.near} of={c.near + c.far} />
              {c.far > 0 && <Bar label="Not nearby" n={c.far} of={c.near + c.far} />}
            </div>
          </section>
        );
      })}
      <p className="text-[11px] text-muted-foreground">
        Counts of choices, ratings, quiz answers, prizes and location checks (never positions).
        Written answers are shown in each journey to people who can see customers.
      </p>
    </div>
  );
}

function Bar({ label, n, of }: { label: string; n: number; of: number }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-28 shrink-0 truncate">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-[var(--chart-2)]"
          style={{ width: `${pct(n, of)}%` }}
        />
      </div>
      <span className="w-14 shrink-0 text-right tabular text-muted-foreground">
        {formatNumber(n)} · {pct(n, of)}%
      </span>
    </div>
  );
}
