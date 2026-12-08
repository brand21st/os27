"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, ShieldCheck } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { countSteps, triggerLabel } from "@/lib/dashboard/automation-format";
import {
  useAutomationOptions,
  useCreateWorkflow,
  useWorkflows,
} from "@/lib/dashboard/automation-queries";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { WorkflowMeta, type WorkflowStatus, type WorkflowTrigger } from "@/lib/dashboard/contracts";
import { formatDate } from "@/lib/dashboard/format";
import { FieldError } from "../network/shared";
import { EmptyState, QueryErrorState } from "../states";
import { AutomationsHeader, WorkflowStatusBadge, timeFmt } from "./shared";
import { TriggerEditor, defaultTrigger } from "./trigger-editor";

type Filter = WorkflowStatus | "all";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "On" },
  { value: "paused", label: "Paused" },
  { value: "draft", label: "Drafts" },
];

function NewWorkflowDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const options = useAutomationOptions();
  const create = useCreateWorkflow();
  const [trigger, setTrigger] = useState<WorkflowTrigger>(defaultTrigger("joined_campaign"));
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<WorkflowMeta>({
    resolver: zodResolver(WorkflowMeta),
    defaultValues: { name: "", description: "" },
  });

  const submit = handleSubmit((meta) =>
    create.mutate(
      { ...meta, trigger },
      { onSuccess: (w) => router.push(`/dashboard/automations/${w.id}`) },
    ),
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New workflow</DialogTitle>
          <DialogDescription>
            It starts as a draft. Add steps, test it, then switch it on when you’re ready.
          </DialogDescription>
        </DialogHeader>
        <form id="new-workflow" onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="wf-name">Name</Label>
            <Input id="wf-name" {...register("name")} aria-invalid={!!errors.name} />
            <FieldError message={errors.name?.message} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wf-desc">Description (optional)</Label>
            <Textarea
              id="wf-desc"
              rows={2}
              {...register("description")}
              aria-invalid={!!errors.description}
            />
            <FieldError message={errors.description?.message} />
          </div>
          {options.data ? (
            <TriggerEditor value={trigger} onChange={setTrigger} options={options.data} />
          ) : options.error ? (
            <p className="text-sm text-destructive">Couldn’t load campaigns and locations.</p>
          ) : (
            <Skeleton className="h-16" />
          )}
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button type="submit" form="new-workflow" disabled={create.isPending || !options.data}>
            {create.isPending ? "Creating…" : "Create draft"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AutomationsPage() {
  const can = useCanWrite("automations");
  const [filter, setFilter] = useState<Filter>("all");
  const [creating, setCreating] = useState(false);
  const { data, error, isPending, refetch } = useWorkflows();
  const options = useAutomationOptions();
  const all = data ?? [];
  const shown = all.filter((w) => filter === "all" || w.status === filter);
  const sum = (k: keyof (typeof all)[number]["stats"]) => all.reduce((a, w) => a + w.stats[k], 0);

  const create = (
    <Button size="sm" disabled={!can.allowed} title={can.reason} onClick={() => setCreating(true)}>
      <Plus /> New workflow
    </Button>
  );

  return (
    <div className="space-y-5">
      <AutomationsHeader
        title="Automations"
        description="Workflows that react to what customers do: award points, tag them, issue a coupon or message them, only ever within their consent."
        actions={create}
      />
      {data && all.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              ["Workflows on", String(all.filter((w) => w.status === "active").length)],
              ["Runs (30 days)", sum("runs30d").toLocaleString("en-IN")],
              ["Waiting on a step", sum("waiting").toLocaleString("en-IN")],
              ["Failed runs (30 days)", sum("failed30d").toLocaleString("en-IN")],
            ] as const
          ).map(([label, v]) => (
            <div key={label} className="rounded-lg border bg-card p-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            {FILTERS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/automations/workflows"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={all.length ? "No workflows here" : "No workflows yet"}
          actions={
            all.length ? (
              <Button size="sm" variant="outline" onClick={() => setFilter("all")}>
                Show all
              </Button>
            ) : (
              create
            )
          }
        >
          {all.length
            ? "Try another tab."
            : "Start with a trigger, such as a customer joining a campaign, then add the steps that should follow."}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[46rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-normal">Workflow</th>
                <th className="px-2 py-2 font-normal">Trigger</th>
                <th className="px-2 py-2 text-right font-normal">Steps</th>
                <th className="px-2 py-2 text-right font-normal">Runs (30d)</th>
                <th className="px-2 py-2 text-right font-normal">Failed</th>
                <th className="px-4 py-2 font-normal">Last run</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((w) => (
                <tr key={w.id} className="hover:bg-muted/40">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/dashboard/automations/${w.id}`}
                      className="font-medium hover:underline"
                    >
                      {w.name}
                    </Link>
                    <span className="ml-2">
                      <WorkflowStatusBadge status={w.status} />
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Version {w.version} · updated {formatDate(w.updatedAt)}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-muted-foreground">
                    {options.data ? triggerLabel(w.trigger, options.data) : "…"}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{countSteps(w.steps)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {w.stats.runs30d.toLocaleString("en-IN")}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {w.stats.failed30d > 0 ? (
                      <Link
                        href={`/dashboard/automations/${w.id}?view=errors`}
                        className="text-red-700 hover:underline dark:text-red-300"
                      >
                        {w.stats.failed30d}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {w.lastRunAt ? timeFmt(w.lastRunAt) : "Never"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-px size-3.5 shrink-0" />
        Messages go only to customers who agreed to that channel, checked at the moment of sending.
        Workflows run on the server; pausing one holds customers where they are until it resumes.
      </p>
      {creating && <NewWorkflowDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
