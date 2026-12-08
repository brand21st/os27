"use client";

import { defaultRegistry, type FlowDiff, type FlowGraph, type FlowIssue } from "@engage/flows";
import { Minus, Pencil, Plus } from "lucide-react";
import { ApiError } from "@/lib/dashboard/api";
import { cn } from "@/lib/utils";
import { StepIcon } from "./flow-icons";
import { CATEGORY_STYLE } from "./flow-model";
import { IssueLine } from "./node-settings";

export const AI_TEXT_MAX = 2000;

export function aiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "AI_RATE_LIMITED")
      return "Your workspace has used its AI requests for this hour. Try again later.";
    if (error.code === "AI_NOT_CONFIGURED") return "AI isn’t set up for this workspace yet.";
    return error.message;
  }
  return "Something went wrong. Try again.";
}

const title = (type: string) => defaultRegistry.get(type)?.title ?? type;

/** Ordered list of the steps in a proposed flow, for review before using it. */
export function StepList({ graph }: { graph: FlowGraph }) {
  return (
    <ol className="space-y-1">
      {graph.nodes.map((n) => {
        const d = defaultRegistry.get(n.type);
        const category = d?.category ?? "automation";
        return (
          <li key={n.id} className="flex items-center gap-2 text-xs">
            <span
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded",
                CATEGORY_STYLE[category].chip,
              )}
            >
              <StepIcon name={d?.icon ?? ""} category={category} className="size-3" />
            </span>
            <span className="truncate">{n.label || title(n.type)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** What an AI edit would change, step by step. */
export function DiffList({ diff }: { diff: FlowDiff }) {
  if (diff.empty)
    return <p className="text-xs text-muted-foreground">No changes to the journey.</p>;
  const name = (s: { type: string; label?: string }) => s.label || title(s.type);
  return (
    <ul className="space-y-1 text-xs">
      {diff.added.map((s) => (
        <li key={`a-${s.id}`} className="flex items-start gap-1.5 text-moss">
          <Plus className="mt-px size-3.5 shrink-0" /> Add “{name(s)}”
        </li>
      ))}
      {diff.removed.map((s) => (
        <li key={`r-${s.id}`} className="flex items-start gap-1.5 text-destructive">
          <Minus className="mt-px size-3.5 shrink-0" /> Remove “{name(s)}”
        </li>
      ))}
      {diff.changed.map((s) => (
        <li key={`c-${s.id}`} className="flex items-start gap-1.5">
          <Pencil className="mt-px size-3.5 shrink-0 text-violet-deep" /> Change “{name(s)}” (
          {s.fields.join(", ")})
        </li>
      ))}
      {(diff.connectionsAdded > 0 || diff.connectionsRemoved > 0) && (
        <li className="text-muted-foreground">
          {diff.connectionsAdded} connection(s) added, {diff.connectionsRemoved} removed
        </li>
      )}
    </ul>
  );
}

export function ProposalIssues({ issues }: { issues: FlowIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="space-y-1">
      {issues.map((i, n) => (
        <IssueLine key={n} issue={i} />
      ))}
    </ul>
  );
}
