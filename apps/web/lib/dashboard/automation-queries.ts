"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type { AutomationOptions } from "./automation-format";
import type {
  TestProfile,
  TestStepResult,
  WorkflowMeta,
  WorkflowRun,
  WorkflowStep,
  WorkflowSummary,
  WorkflowTrigger,
} from "./contracts";
import {
  createDemoWorkflow,
  demoAutomationOptions,
  demoWorkflow,
  demoWorkflowAction,
  demoWorkflowRuns,
  demoWorkflows,
  saveDemoWorkflow,
  testDemoWorkflow,
  type WorkflowCommand,
} from "./demo-automations";

/*
 * API (M6):
 *   GET  /automations/workflows                  POST /automations/workflows
 *   GET  /automations/workflows/:id              PUT  /automations/workflows/:id { …, version }
 *   POST /automations/workflows/:id/activate|pause|resume
 *   GET  /automations/workflows/:id/runs         POST /automations/workflows/:id/test
 *   GET  /automations/options (campaigns, locations, rewards, coupons, tiers, unavailable actions)
 * The database runs workflows when a join, verified visit or reward claim is recorded; the worker
 * resumes waits and finds inactive customers. Points are posted once per run and step. Reading
 * needs campaigns.read; changing needs campaigns.manage.
 */

const delay = <T>(v: T, ms = 350) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const demoCall = <T>(fn: () => T, ms?: number) =>
  new Promise<T>((r) => r(fn())).then((v) => delay(v, ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const enc = encodeURIComponent;

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgId: org?.id ?? "", orgKey: demo ? (org?.id ?? "demo") : "live" };
}

export function useWorkflows() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["workflows", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoWorkflows(orgId))
        : apiFetch<{ items: WorkflowSummary[] }>("/automations/workflows").then((r) => r.items),
  });
}

export function useWorkflow(id: string) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["workflows", orgKey, id],
    queryFn: () =>
      demo
        ? demoCall(() => demoWorkflow(orgId, id))
        : apiFetch<WorkflowSummary | null>(`/automations/workflows/${enc(id)}`),
  });
}

export function useWorkflowRuns(id: string) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["workflow-runs", orgKey, id],
    queryFn: () =>
      demo
        ? demoCall(() => demoWorkflowRuns(orgId, id))
        : apiFetch<{ items: WorkflowRun[] }>(`/automations/workflows/${enc(id)}/runs`).then(
            (r) => r.items,
          ),
  });
}

export function useAutomationOptions() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["automation-options", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoAutomationOptions(orgId), 150)
        : apiFetch<AutomationOptions>("/automations/options"),
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["workflows"] });
    qc.invalidateQueries({ queryKey: ["workflow-runs"] });
    qc.invalidateQueries({ queryKey: ["audit-log"] });
  };
}

export function useCreateWorkflow() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: WorkflowMeta & { trigger: WorkflowTrigger }) =>
      demo
        ? demoCall(() => createDemoWorkflow(orgId, input))
        : apiFetch<WorkflowSummary>("/automations/workflows", {
            method: "POST",
            body: JSON.stringify(input),
          }),
    onSuccess: () => {
      invalidate();
      toast.success("Draft workflow created", demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t create the workflow", { description: e.message }),
  });
}

export function useSaveWorkflow(id: string) {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (
      input: WorkflowMeta & { trigger: WorkflowTrigger; steps: WorkflowStep[]; version: number },
    ) =>
      demo
        ? demoCall(() => saveDemoWorkflow(orgId, id, input))
        : apiFetch<WorkflowSummary>(`/automations/workflows/${enc(id)}`, {
            method: "PUT",
            body: JSON.stringify(input),
          }),
    onSuccess: () => {
      invalidate();
      toast.success("Workflow saved", demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the workflow", { description: e.message }),
  });
}

const DONE: Record<WorkflowCommand, string> = {
  activate: "Workflow switched on",
  pause: "Workflow paused",
  resume: "Workflow resumed",
};

export function useWorkflowCommand(id: string) {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (cmd: WorkflowCommand) =>
      demo
        ? demoCall(() => demoWorkflowAction(orgId, id, cmd))
        : apiFetch<WorkflowSummary>(`/automations/workflows/${enc(id)}/${cmd}`, {
            method: "POST",
          }),
    onSuccess: (_w, cmd) => {
      invalidate();
      toast.success(DONE[cmd], demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t change the workflow", { description: e.message }),
  });
}

export function useTestWorkflow(id: string) {
  const { demo, orgId } = useMode();
  return useMutation({
    mutationFn: (v: { steps: WorkflowStep[]; trigger: WorkflowTrigger; profile: TestProfile }) =>
      demo
        ? demoCall(() => testDemoWorkflow(orgId, v, v.profile), 500)
        : apiFetch<{ steps: TestStepResult[] }>(`/automations/workflows/${enc(id)}/test`, {
            method: "POST",
            body: JSON.stringify(v),
          }).then((r) => r.steps),
    onError: (e) => toast.error("Couldn’t run the test", { description: e.message }),
  });
}
