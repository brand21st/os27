"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type { Experiment, ExperimentInputParsed } from "./contracts";
import {
  createDemoExperiment,
  demoExperiment,
  demoExperimentOptions,
  demoExperiments,
  startDemoExperiment,
  stopDemoExperiment,
  updateDemoExperiment,
} from "./demo-experiments";
import type { ExperimentOptions } from "./experiment-stats";

/*
 * API (M6, apps/api/src/experiments):
 *   GET  /experiments                 POST /experiments              (draft)
 *   GET  /experiments/:id             PUT  /experiments/:id          (drafts only)
 *   POST /experiments/:id/start       POST /experiments/:id/stop { reason }
 *   GET  /experiments/options         (campaigns, rewards, locations the caller may use)
 * Assignment is sticky per customer and happens server-side; results are computed by the API
 * from verified events only. Changing needs campaigns.manage; reading needs campaigns.read.
 * The player app asks POST /me/organizations/:orgId/experiments/exposures which variant to show.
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

export function useExperiments() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["experiments", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoExperiments(orgId))
        : apiFetch<{ items: Experiment[] }>("/experiments").then((r) => r.items),
  });
}

export function useExperiment(id: string) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["experiments", orgKey, id],
    queryFn: () =>
      demo
        ? demoCall(() => demoExperiment(orgId, id))
        : apiFetch<Experiment | null>(`/experiments/${enc(id)}`),
  });
}

export function useExperimentOptions() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["experiment-options", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoExperimentOptions(orgId), 150)
        : apiFetch<ExperimentOptions>("/experiments/options"),
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["experiments"] });
    qc.invalidateQueries({ queryKey: ["audit-log"] });
  };
}

export function useSaveExperiment(id: string | null) {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: ExperimentInputParsed) =>
      demo
        ? demoCall(() =>
            id ? updateDemoExperiment(orgId, id, input) : createDemoExperiment(orgId, input),
          )
        : apiFetch<Experiment>(id ? `/experiments/${enc(id)}` : "/experiments", {
            method: id ? "PUT" : "POST",
            body: JSON.stringify(input),
          }),
    onSuccess: () => {
      invalidate();
      toast.success(id ? "Draft saved" : "Draft experiment created", demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the experiment", { description: e.message }),
  });
}

export function useStartExperiment(id: string) {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () =>
      demo
        ? demoCall(() => startDemoExperiment(orgId, id))
        : apiFetch<Experiment>(`/experiments/${enc(id)}/start`, { method: "POST" }),
    onSuccess: () => {
      invalidate();
      toast.success("Experiment started", demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t start the experiment", { description: e.message }),
  });
}

export function useStopExperiment(id: string) {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (reason: string) =>
      demo
        ? demoCall(() => stopDemoExperiment(orgId, id, reason))
        : apiFetch<Experiment>(`/experiments/${enc(id)}/stop`, {
            method: "POST",
            body: JSON.stringify({ reason }),
          }),
    onSuccess: () => {
      invalidate();
      toast.success("Experiment stopped", demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t stop the experiment", { description: e.message }),
  });
}
