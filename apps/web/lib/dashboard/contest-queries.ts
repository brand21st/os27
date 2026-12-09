"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  Contest,
  ContestEntry,
  ContestInput,
  ContestInputParsed,
  ModerationInput,
  ScoreInputParsed,
} from "./contracts";
import {
  type ContestAction,
  demoContest,
  demoContestAction,
  demoContestEntries,
  demoContests,
  moderateDemoEntry,
  saveDemoContest,
  scoreDemoEntry,
} from "./demo-contests";

export type { ContestAction };

/*
 * API (M6, apps/api/src/contests):
 *   GET  /contests                         GET /contests/:id
 *   POST /contests                         PATCH /contests/:id   (draft or scheduled only)
 *   POST /contests/:id/publish | /close-entries | /publish-results
 *   GET  /contests/:id/entries             organisers: with entrants; judges: anonymised
 *   POST /contests/:id/entries/:eid/moderate   { decision, reason }
 *   PUT  /contests/:id/entries/:eid/score      { scores, note }  (assigned judges only)
 * Publishing results awards the linked rewards in the same transaction.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const demoCall = <T>(fn: () => T) => new Promise<T>((r) => r(fn())).then((v) => delay(v));

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgId: org?.id ?? "", orgKey: demo ? (org?.id ?? "demo") : "live" };
}

const path = (id: string) => `/contests/${encodeURIComponent(id)}`;

/* ---------- Form <-> model ---------- */

export function contestToInput(c: Contest | null): ContestInput {
  return {
    name: c?.name ?? "",
    kind: c?.kind ?? "photo",
    description: c?.description ?? "",
    rules: c?.rules ?? "",
    entryOpensAt: c?.entryOpensAt ?? "",
    entryClosesAt: c?.entryClosesAt ?? "",
    judgingEndsAt: c?.judgingEndsAt ?? "",
    maxEntriesPerPerson: c?.maxEntriesPerPerson ?? 1,
    criteria: c?.criteria.map((k) => ({ ...k })) ?? [
      { name: "Creativity", description: "Original and memorable", weight: 50 },
      { name: "Quality", description: "Well made and clearly presented", weight: 50 },
    ],
    judgeIds: c?.judges.map((j) => j.id) ?? [],
    prizes: c?.prizes.map((p) => ({ rewardId: p.reward?.id ?? "", label: p.label })) ?? [
      { rewardId: "", label: "" },
    ],
  };
}

/* ---------- Queries ---------- */

export function useContests() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["contests", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoContests(orgId))
        : apiFetch<{ items: Contest[] }>("/contests").then((r) => r.items),
  });
}

/** null when it doesn't exist or belongs to another organisation. */
export function useContest(id: string) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["contest", orgKey, id],
    enabled: !!id,
    queryFn: () => (demo ? demoCall(() => demoContest(orgId, id)) : apiFetch<Contest>(path(id))),
  });
}

export function useContestEntries(id: string, enabled = true) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["contest-entries", orgKey, id],
    enabled,
    queryFn: () =>
      demo
        ? demoCall(() => demoContestEntries(orgId, id))
        : apiFetch<{ items: ContestEntry[] }>(`${path(id)}/entries`).then((r) => r.items),
  });
}

/* ---------- Mutations ---------- */

function useContestMutation<V, R>(opts: {
  demo: (v: V, orgId: string) => R;
  live: (v: V) => { path: string; method: "POST" | "PATCH" | "PUT"; body?: unknown };
  success?: (v: V, r: R) => string;
  failure: string;
}) {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => {
      if (demo) return demoCall(() => opts.demo(v, orgId));
      const { path: p, method, body } = opts.live(v);
      return apiFetch<R>(p, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    },
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["contests"] });
      qc.invalidateQueries({ queryKey: ["contest"] });
      qc.invalidateQueries({ queryKey: ["contest-entries"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
      if (opts.success) toast.success(opts.success(v, r), demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error(opts.failure, { description: e.message }),
  });
}

export function useSaveContest() {
  return useContestMutation<{ id?: string; input: ContestInputParsed }, Contest>({
    demo: (v, orgId) => saveDemoContest(orgId, v.input, v.id),
    live: (v) =>
      v.id
        ? { path: path(v.id), method: "PATCH", body: v.input }
        : { path: "/contests", method: "POST", body: v.input },
    success: (v, c) => (v.id ? `${c.name} saved` : `${c.name} saved as a draft`),
    failure: "Couldn’t save the contest",
  });
}

const ACTION_PATH: Record<ContestAction, string> = {
  publish: "publish",
  close_entries: "close-entries",
  publish_results: "publish-results",
};

export function useContestAction() {
  return useContestMutation<{ id: string; action: ContestAction }, Contest>({
    demo: (v, orgId) => demoContestAction(orgId, v.id, v.action),
    live: (v) => ({ path: `${path(v.id)}/${ACTION_PATH[v.action]}`, method: "POST" }),
    success: (v, c) =>
      v.action === "publish"
        ? c.status === "open"
          ? "Entries are open"
          : "Contest scheduled"
        : v.action === "close_entries"
          ? "Entries closed. Judging can finish now."
          : "Results published",
    failure: "That didn’t work",
  });
}

export function useModerateEntry() {
  return useContestMutation<
    { contestId: string; entryId: string; input: ModerationInput },
    ContestEntry
  >({
    demo: (v, orgId) => moderateDemoEntry(orgId, v.contestId, v.entryId, v.input),
    live: (v) => ({
      path: `${path(v.contestId)}/entries/${encodeURIComponent(v.entryId)}/moderate`,
      method: "POST",
      body: v.input,
    }),
    success: (_v, e) => (e.moderation === "approved" ? "Entry approved" : "Entry rejected"),
    failure: "Couldn’t moderate the entry",
  });
}

export function useScoreEntry() {
  return useContestMutation<
    { contestId: string; entryId: string; input: ScoreInputParsed },
    ContestEntry
  >({
    demo: (v, orgId) => scoreDemoEntry(orgId, v.contestId, v.entryId, v.input),
    live: (v) => ({
      path: `${path(v.contestId)}/entries/${encodeURIComponent(v.entryId)}/score`,
      method: "PUT",
      body: v.input,
    }),
    success: (_v, e) => `Score saved for “${e.title}”`,
    failure: "Couldn’t save the score",
  });
}
