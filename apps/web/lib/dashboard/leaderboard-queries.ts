"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  Leaderboard,
  LeaderboardInput,
  LeaderboardInputParsed,
  LeaderboardStandings,
} from "./contracts";
import {
  type LeaderboardAction,
  demoLeaderboardAction,
  demoLeaderboardById,
  demoLeaderboards,
  demoStandings,
  saveDemoLeaderboard,
} from "./demo-leaderboards";

export type { LeaderboardAction };

/*
 * Proposed API (M6):
 *   GET  /leaderboards               GET /leaderboards/:id       GET /leaderboards/:id/standings
 *   POST /leaderboards               PATCH /leaderboards/:id     (draft or live; a live board's
 *                                                                source and dates are locked)
 *   POST /leaderboards/:id/publish | /close                     DELETE /leaderboards/:id (drafts)
 * The server ranks from verified activity only. Standings include `customer` only for staff
 * with customers.read; public and player views get nicknames or "Player 1234" names. Closing
 * freezes the standings in the same transaction that records the prize winners.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const demoCall = <T>(fn: () => T) => new Promise<T>((r) => r(fn())).then((v) => delay(v));

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgId: org?.id ?? "", orgKey: demo ? (org?.id ?? "demo") : "live" };
}

const path = (id: string) => `/leaderboards/${encodeURIComponent(id)}`;

/* ---------- Form <-> model ---------- */

export function leaderboardToInput(b: Leaderboard | null): LeaderboardInput {
  const s = b?.source;
  return {
    name: b?.name ?? "",
    description: b?.description ?? "",
    source: s?.kind ?? "loyalty",
    huntId: s?.kind === "hunt" ? s.hunt.id : "",
    rankBy: s?.kind === "hunt" ? s.rankBy : "points",
    challengeIds: s?.kind === "challenges" ? s.challenges.map((c) => c.id) : [],
    period: b?.period ?? "this_month",
    startsAt: b?.startsAt ?? "",
    endsAt: b?.endsAt ?? "",
    size: b?.size ?? 10,
    visibility: b?.visibility ?? "participants",
    display: b?.display ?? "nickname",
    prizes:
      b?.prizes.map((p) => ({ fromRank: p.fromRank, toRank: p.toRank, rewardId: p.reward.id })) ??
      [],
  };
}

/* ---------- Queries ---------- */

export function useLeaderboards() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["leaderboards", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoLeaderboards(orgId))
        : apiFetch<{ items: Leaderboard[] }>("/leaderboards").then((r) => r.items),
  });
}

/** null when it doesn't exist or belongs to another organisation. */
export function useLeaderboard(id: string) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["leaderboard", orgKey, id],
    enabled: !!id,
    queryFn: () =>
      demo ? demoCall(() => demoLeaderboardById(orgId, id)) : apiFetch<Leaderboard>(path(id)),
  });
}

export function useStandings(id: string, enabled: boolean) {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["leaderboard-standings", orgKey, id],
    enabled,
    queryFn: () =>
      demo
        ? demoCall(() => demoStandings(orgId, id))
        : apiFetch<LeaderboardStandings>(`${path(id)}/standings`),
  });
}

/* ---------- Mutations ---------- */

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["leaderboards", "leaderboard", "leaderboard-standings", "audit-log"])
      qc.invalidateQueries({ queryKey: [k] });
  };
}

export function useSaveLeaderboard() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: LeaderboardInputParsed }) =>
      demo
        ? demoCall(() => saveDemoLeaderboard(orgId, input, id))
        : apiFetch<Leaderboard>(id ? path(id) : "/leaderboards", {
            method: id ? "PATCH" : "POST",
            body: JSON.stringify(input),
          }),
    onSuccess: (b, v) => {
      invalidate();
      toast.success(
        v.id ? `${b.name} saved` : `${b.name} saved as a draft`,
        demo ? DEMO_NOTE : undefined,
      );
    },
    onError: (e) => toast.error("Couldn’t save the leaderboard", { description: e.message }),
  });
}

const DONE: Record<LeaderboardAction, (b: Leaderboard) => string> = {
  publish: (b) => `${b.name} is live`,
  close: (b) => `${b.name} closed — standings frozen`,
  delete: (b) => `${b.name} deleted`,
};

export function useLeaderboardAction() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: LeaderboardAction }) =>
      demo
        ? demoCall(() => demoLeaderboardAction(orgId, id, action))
        : action === "delete"
          ? apiFetch<Leaderboard>(path(id), { method: "DELETE" })
          : apiFetch<Leaderboard>(`${path(id)}/${action}`, { method: "POST" }),
    onSuccess: (b, v) => {
      invalidate();
      toast.success(DONE[v.action](b), demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("That didn’t work", { description: e.message }),
  });
}
