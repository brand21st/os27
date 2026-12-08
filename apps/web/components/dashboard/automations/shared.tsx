"use client";

import type { ReactNode } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { StepOutcome, WorkflowRun, WorkflowStatus } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { DemoBadge } from "../states";
import { useWorkspace } from "../workspace-context";

const STATUS: Record<WorkflowStatus, { label: string; tone: string }> = {
  draft: { label: "Draft", tone: "bg-muted text-muted-foreground before:bg-muted-foreground/50" },
  active: {
    label: "On",
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  },
  paused: {
    label: "Paused",
    tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500",
  },
};

const dot =
  "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap before:size-1.5 before:rounded-full";

export function WorkflowStatusBadge({ status }: { status: WorkflowStatus }) {
  return <span className={cn(dot, STATUS[status].tone)}>{STATUS[status].label}</span>;
}

const RUN: Record<WorkflowRun["status"], { label: string; tone: string }> = {
  completed: {
    label: "Completed",
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  },
  waiting: {
    label: "Waiting",
    tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300 before:bg-sky-500",
  },
  stopped: {
    label: "Didn’t qualify",
    tone: "bg-muted text-muted-foreground before:bg-muted-foreground/50",
  },
  failed: {
    label: "Failed",
    tone: "bg-red-500/10 text-red-700 dark:text-red-300 before:bg-red-500",
  },
};

export function RunStatusBadge({ status }: { status: WorkflowRun["status"] }) {
  return <span className={cn(dot, RUN[status].tone)}>{RUN[status].label}</span>;
}

export const OUTCOME: Record<StepOutcome, { label: string; tone: string }> = {
  done: { label: "Done", tone: "text-emerald-700 dark:text-emerald-300" },
  skipped: { label: "Skipped", tone: "text-amber-700 dark:text-amber-300" },
  failed: { label: "Failed", tone: "text-red-700 dark:text-red-300" },
  waiting: { label: "Waiting", tone: "text-sky-700 dark:text-sky-300" },
  stopped: { label: "Stopped", tone: "text-muted-foreground" },
};

export function AutomationsHeader({
  title,
  description,
  actions,
  badge,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  badge?: ReactNode;
}) {
  const { demo } = useWorkspace();
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          {title} {badge} {demo && <DemoBadge />}
        </h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export const ANY = "__any";

/** A labelled single-choice select over a fixed list. */
export function Pick<T extends string>({
  id,
  value,
  onChange,
  items,
  disabled,
  className,
  "aria-label": ariaLabel,
}: {
  id?: string;
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: string }[];
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => v !== null && onChange(String(v) as T)}
      items={items}
      disabled={disabled}
    >
      <SelectTrigger id={id} aria-label={ariaLabel} className={cn("w-full", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export const timeFmt = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }) + " UTC";
