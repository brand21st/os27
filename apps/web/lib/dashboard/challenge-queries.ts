"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  Challenge,
  ChallengeInput,
  ChallengeInputParsed,
  ChallengeResults,
} from "./contracts";
import {
  type ChallengeAction,
  demoChallenge,
  demoChallengeAction,
  demoChallengeResults,
  demoChallenges,
  saveDemoChallenge,
} from "./demo-challenges";

export type { ChallengeAction };

/*
 * API (apps/api/src/challenges):
 *   GET  /challenges                 GET /challenges/:id         GET /challenges/:id/results
 *   POST /challenges                 PATCH /challenges/:id       (draft or paused)
 *   POST /challenges/:id/activate | /pause | /resume | /end
 * Players use /me/organizations/:orgId/challenges and /me/challenges/:id/quiz | /code. The
 * server checks answers and codes, so players never receive them, and awards points and
 * rewards in the same transaction as the completion.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const demoCall = <T>(fn: () => T) => new Promise<T>((r) => r(fn())).then((v) => delay(v));

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgId: org?.id ?? "", orgKey: demo ? (org?.id ?? "demo") : "live" };
}

const path = (id: string) => `/challenges/${encodeURIComponent(id)}`;

/* ---------- Form <-> model ---------- */

const blankQuestion = () => ({
  prompt: "",
  options: [{ text: "" }, { text: "" }, { text: "" }],
  correct: 0,
});

export function challengeToInput(c: Challenge | null): ChallengeInput {
  const g = c?.goal;
  return {
    name: c?.name ?? "",
    description: c?.description ?? "",
    kind: g?.kind ?? "quiz",
    startsAt: c?.startsAt ?? "",
    endsAt: c?.endsAt ?? "",
    points: c?.points ?? 50,
    rewardId: c?.reward?.id ?? "",
    repeat: c?.repeat ?? "once",
    businessIds: c?.businesses.map((b) => b.id) ?? [],
    questions:
      g?.kind === "quiz"
        ? g.questions.map((x) => ({
            id: x.id,
            prompt: x.prompt,
            options: x.options.map((text) => ({ text })),
            correct: x.correct,
          }))
        : [blankQuestion()],
    passMark: g?.kind === "quiz" ? g.passMark : 1,
    visits: g?.kind === "visits" ? g.visits : 3,
    distinctBusinesses: g?.kind === "visits" ? g.distinctBusinesses : true,
    withinDays: g?.kind === "visits" && g.withinDays ? String(g.withinDays) : "",
    code: g?.kind === "secret_code" ? g.code : "",
    hint: g?.kind === "secret_code" ? g.hint : "",
  };
}

export { blankQuestion };

/* ---------- Queries ---------- */

export function useChallenges() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["challenges", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoChallenges(orgId))
        : apiFetch<{ items: Challenge[] }>("/challenges").then((r) => r.items),
  });
}

/** null when it doesn't exist or belongs to another organisation. */
export function useChallenge(id: string) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["challenge", orgKey, id],
    enabled: !!id,
    queryFn: () =>
      demo ? demoCall(() => demoChallenge(orgId, id)) : apiFetch<Challenge>(path(id)),
  });
}

export function useChallengeResults(id: string, enabled: boolean) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["challenge-results", orgKey, id],
    enabled,
    queryFn: () =>
      demo
        ? demoCall(() => demoChallengeResults(orgId, id))
        : apiFetch<ChallengeResults>(`${path(id)}/results`),
  });
}

/* ---------- Mutations ---------- */

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const k of [
      "challenges",
      "challenge",
      "challenge-results",
      "festival-overview",
      "audit-log",
    ])
      qc.invalidateQueries({ queryKey: [k] });
  };
}

export function useSaveChallenge() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: ChallengeInputParsed }) =>
      demo
        ? demoCall(() => saveDemoChallenge(orgId, input, id))
        : apiFetch<Challenge>(id ? path(id) : "/challenges", {
            method: id ? "PATCH" : "POST",
            body: JSON.stringify(input),
          }),
    onSuccess: (c, v) => {
      invalidate();
      toast.success(
        v.id ? `${c.name} saved` : `${c.name} saved as a draft`,
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t save the challenge", { description: e.message }),
  });
}

const DONE: Record<ChallengeAction, (c: Challenge) => string> = {
  activate: (c) => (c.status === "active" ? `${c.name} is live` : `${c.name} is scheduled`),
  pause: (c) => `${c.name} paused`,
  resume: (c) => `${c.name} resumed`,
  end: (c) => `${c.name} ended`,
};

export function useChallengeAction() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: ChallengeAction }) =>
      demo
        ? demoCall(() => demoChallengeAction(orgId, id, action))
        : apiFetch<Challenge>(`${path(id)}/${action}`, { method: "POST" }),
    onSuccess: (c, v) => {
      invalidate();
      toast.success(DONE[v.action](c), demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("That didn’t work", { description: e.message }),
  });
}
