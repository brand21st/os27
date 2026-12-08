"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FlaskConical,
  Pause,
  Play,
  Power,
  Save,
  Undo2,
  Workflow,
} from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { type AutomationOptions, workflowProblems } from "@/lib/dashboard/automation-format";
import {
  useAutomationOptions,
  useSaveWorkflow,
  useWorkflow,
  useWorkflowCommand,
} from "@/lib/dashboard/automation-queries";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  WorkflowMeta,
  type WorkflowStep,
  type WorkflowSummary,
  type WorkflowTrigger,
} from "@/lib/dashboard/contracts";
import { formatDate } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { QueryErrorState, StatePanel } from "../states";
import { StepTree } from "./builder";
import { ErrorsView, RunsView } from "./runs";
import { AutomationsHeader, WorkflowStatusBadge, timeFmt } from "./shared";
import { TestDialog } from "./test-dialog";
import { TriggerEditor } from "./trigger-editor";

const VIEWS = [
  { id: "builder", label: "Builder" },
  { id: "runs", label: "Execution history" },
  { id: "errors", label: "Error log" },
] as const;
type View = (typeof VIEWS)[number]["id"];
const isView = (v: string | null): v is View => VIEWS.some((x) => x.id === v);

interface Draft {
  name: string;
  description: string;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
}
const draftOf = (w: WorkflowSummary): Draft => ({
  name: w.name,
  description: w.description,
  trigger: structuredClone(w.trigger),
  steps: structuredClone(w.steps),
});

function Detail({ w, o }: { w: WorkflowSummary; o: AutomationOptions }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("view");
  const view: View = isView(raw) ? raw : "builder";
  const can = useCanWrite("automations");
  const save = useSaveWorkflow(w.id);
  const cmd = useWorkflowCommand(w.id);
  const [draft, setDraft] = useState<Draft>(() => draftOf(w));
  const [metaErrors, setMetaErrors] = useState<{ name?: string; description?: string }>({});
  const [testing, setTesting] = useState(false);
  const [confirm, setConfirm] = useState<"activate" | "pause" | "resume" | null>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(w));
  const editable = can.allowed && w.status !== "active";
  const problems = workflowProblems(draft, o);
  const busy = save.isPending || cmd.isPending;

  const doSave = () => {
    const meta = WorkflowMeta.safeParse({ name: draft.name, description: draft.description });
    if (!meta.success) {
      const f = meta.error.flatten().fieldErrors;
      setMetaErrors({ name: f.name?.[0], description: f.description?.[0] });
      return;
    }
    setMetaErrors({});
    save.mutate({ ...meta.data, trigger: draft.trigger, steps: draft.steps, version: w.version });
  };

  const switchOn = w.status === "draft" ? "activate" : "resume";
  const blockedReason = !can.allowed
    ? can.reason
    : dirty
      ? "Save your changes first."
      : problems.length
        ? "Fix the problems under Checks first."
        : undefined;

  const actions = (
    <>
      <Button size="sm" variant="outline" onClick={() => setTesting(true)}>
        <FlaskConical /> Test workflow
      </Button>
      {w.status === "active" ? (
        <Button
          size="sm"
          variant="outline"
          disabled={!can.allowed || busy}
          title={can.reason}
          onClick={() => setConfirm("pause")}
        >
          <Pause /> Pause
        </Button>
      ) : (
        <Button
          size="sm"
          disabled={!!blockedReason || busy}
          title={blockedReason}
          onClick={() => setConfirm(switchOn)}
        >
          {w.status === "draft" ? <Power /> : <Play />}
          {w.status === "draft" ? "Switch on" : "Resume"}
        </Button>
      )}
    </>
  );

  const CONFIRM = {
    activate: {
      title: `Switch on ${w.name}?`,
      body: "From now on, every customer who matches the trigger enters the workflow. It doesn’t apply to anything that happened before.",
      label: "Switch on",
    },
    resume: {
      title: `Resume ${w.name}?`,
      body: `Customers held while it was paused continue from where they stopped, and new triggers start runs again. You’re resuming version ${w.version}.`,
      label: "Resume",
    },
    pause: {
      title: `Pause ${w.name}?`,
      body: `New triggers won’t start runs. The ${w.stats.waiting} customer${w.stats.waiting === 1 ? "" : "s"} waiting on a step stay where they are until you resume. Nothing is undone.`,
      label: "Pause",
    },
  } as const;

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/automations"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Automations
      </Link>
      <AutomationsHeader
        title={w.name}
        badge={<WorkflowStatusBadge status={w.status} />}
        description={
          <>
            Version {w.version} · saved {formatDate(w.updatedAt)} by {w.updatedBy}
            {w.lastRunAt && <> · last run {timeFmt(w.lastRunAt)}</>}
          </>
        }
        actions={actions}
      />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Runs (30 days)", w.stats.runs30d],
            ["Completed", w.stats.completed30d],
            ["Waiting on a step", w.stats.waiting],
            ["Failed", w.stats.failed30d],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">
              {v.toLocaleString("en-IN")}
            </dd>
          </div>
        ))}
      </dl>
      <nav
        aria-label="Workflow"
        className="-mb-px flex gap-1 overflow-x-auto border-b [scrollbar-width:none]"
      >
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-current={v.id === view ? "page" : undefined}
            onClick={() =>
              router.replace(v.id === "builder" ? pathname : `${pathname}?view=${v.id}`, {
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
            {v.id === "errors" && w.stats.failed30d > 0 && (
              <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-medium text-white tabular-nums">
                {w.stats.failed30d}
              </span>
            )}
          </button>
        ))}
      </nav>

      {view === "runs" ? (
        <RunsView id={w.id} />
      ) : view === "errors" ? (
        <ErrorsView id={w.id} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-5">
            {w.status === "active" && can.allowed && (
              <p className="flex items-start gap-2 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
                <Pause className="mt-0.5 size-4 shrink-0" />
                This workflow is on, so it can’t be edited. Pause it to make changes; customers
                already in it wait until you resume.
              </p>
            )}
            <section className="space-y-3 rounded-lg border bg-card p-4">
              <h2 className="text-sm font-medium">Details</h2>
              <div className="space-y-1.5">
                <Label htmlFor="wf-name">Name</Label>
                <Input
                  id="wf-name"
                  value={draft.name}
                  disabled={!editable}
                  aria-invalid={!!metaErrors.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
                <FieldError message={metaErrors.name} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wf-desc">Description</Label>
                <Textarea
                  id="wf-desc"
                  rows={2}
                  value={draft.description}
                  disabled={!editable}
                  aria-invalid={!!metaErrors.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
                <FieldError message={metaErrors.description} />
              </div>
            </section>
            <section className="space-y-3 rounded-lg border bg-card p-4">
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <Workflow className="size-4 text-muted-foreground" /> Trigger
              </h2>
              <TriggerEditor
                value={draft.trigger}
                onChange={(trigger) => setDraft({ ...draft, trigger })}
                options={o}
                disabled={!editable}
              />
            </section>
            <section className="space-y-3">
              <h2 className="text-sm font-medium">Then</h2>
              <StepTree
                steps={draft.steps}
                setSteps={(fn) => setDraft((d) => ({ ...d, steps: fn(d.steps) }))}
                o={o}
                readOnly={!editable}
              />
            </section>
            {editable && (
              <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
                <Button size="sm" disabled={!dirty || busy} onClick={doSave}>
                  <Save /> {save.isPending ? "Saving…" : "Save changes"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!dirty || busy}
                  onClick={() => {
                    setDraft(draftOf(w));
                    setMetaErrors({});
                  }}
                >
                  <Undo2 /> Discard
                </Button>
                <span className="text-xs text-muted-foreground">
                  {dirty ? "Unsaved changes" : "All changes saved"}
                </span>
              </div>
            )}
          </div>
          <aside className="space-y-3">
            <section className="space-y-2 rounded-lg border bg-card p-4">
              <h2 className="text-sm font-medium">Checks</h2>
              {problems.length === 0 ? (
                <p className="flex items-start gap-2 text-sm text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> No problems found.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {problems.map((p) => (
                    <li key={p} className="flex items-start gap-2 text-sm">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                      {p}
                    </li>
                  ))}
                </ul>
              )}
              {w.status === "active" && problems.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Affected steps fail for new runs until this is fixed.
                </p>
              )}
            </section>
            <section className="space-y-1.5 rounded-lg border bg-card p-4 text-xs text-muted-foreground">
              <h2 className="text-sm font-medium text-foreground">Consent and limits</h2>
              <p>
                WhatsApp messages use approved templates only and go only to customers who agreed to
                them, checked when sending.
              </p>
              <p>
                Each customer can be in a workflow once at a time; a new trigger while they’re in it
                is ignored.
              </p>
              <p>
                Every step is recorded in the execution history and every change in the audit log.
              </p>
            </section>
          </aside>
        </div>
      )}

      {testing && (
        <TestDialog
          id={w.id}
          steps={draft.steps}
          trigger={draft.trigger}
          o={o}
          onClose={() => setTesting(false)}
        />
      )}
      {confirm && (
        <Dialog open onOpenChange={(v) => !v && setConfirm(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{CONFIRM[confirm].title}</DialogTitle>
              <DialogDescription>{CONFIRM[confirm].body}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                disabled={cmd.isPending}
                onClick={() => cmd.mutate(confirm, { onSettled: () => setConfirm(null) })}
              >
                {cmd.isPending ? "Working…" : CONFIRM[confirm].label}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function WorkflowDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isPending, refetch } = useWorkflow(id);
  const options = useAutomationOptions();
  if (isPending || options.isPending) return <Skeleton className="h-96" />;
  if (error || options.error)
    return (
      <QueryErrorState
        error={(error ?? options.error)!}
        endpoint={
          error ? "GET /api/v1/automations/workflows/:id" : "GET /api/v1/automations/options"
        }
        onRetry={() => (error ? refetch() : options.refetch())}
        className="py-16"
      />
    );
  if (!data)
    return (
      <StatePanel icon={<Workflow />} title="Workflow not found" className="py-16">
        It may belong to another organisation.
      </StatePanel>
    );
  return <Detail key={`${data.id}-${data.version}-${data.status}`} w={data} o={options.data} />;
}
