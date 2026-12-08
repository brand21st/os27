"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch } from "@/lib/dashboard/api";
import type {
  JoinInput,
  PlayCampaign,
  PlayerState,
  PlayStanding,
  VerifyInput,
  VerifyResult,
} from "./contracts";
import {
  claimDemoReward,
  demoPlayCampaign,
  demoPlayer,
  demoStandingsFor,
  isDemoSlug,
  joinDemo,
  leaveDemo,
  verifyDemo,
} from "./demo-play";

/*
 * Proposed public API (M7). Players sign in with a one-time code sent to their phone; the
 * session cookie identifies them. Every verification and claim is decided by the API in one
 * transaction, with rate limits on wrong codes.
 *   GET  /public/campaigns/:slug              GET  /public/campaigns/:slug/me
 *   POST /public/campaigns/:slug/join         POST /public/actions/verify
 *   POST /public/campaigns/:slug/reward-claim GET  /public/campaigns/:slug/leaderboard
 */

/** Player sign-in isn't live yet, so joining and playing only work on demo games. */
export const PLAY_LIVE = { live: false, milestone: "M7" } as const;
export const LIVE_REASON = `Playing opens when player sign-in ships (${PLAY_LIVE.milestone}).`;

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const demoCall = <T>(fn: () => T, ms?: number) =>
  new Promise<T>((r) => r(fn())).then((v) => delay(v, ms));
const enc = encodeURIComponent;

export function usePlayCampaign(slug: string) {
  const demo = isDemoSlug(slug);
  return useQuery({
    queryKey: ["play-campaign", slug],
    queryFn: () =>
      demo
        ? demoCall(() => demoPlayCampaign(slug), 200)
        : apiFetch<PlayCampaign>(`/public/campaigns/${enc(slug)}`),
  });
}

export function usePlayer(slug: string) {
  const demo = isDemoSlug(slug);
  return useQuery({
    queryKey: ["play-me", slug],
    queryFn: async () => {
      if (demo) return demoCall(() => demoPlayer(slug), 150);
      try {
        return await apiFetch<PlayerState>(`/public/campaigns/${enc(slug)}/me`);
      } catch (e) {
        if (e instanceof ApiError && e.kind === "unauthenticated") return null;
        throw e;
      }
    },
    // While staff are confirming a visit, check back every few seconds.
    refetchInterval: (q) =>
      q.state.data?.pending.some((p) => p.status === "pending") ? 3000 : false,
  });
}

export function useStandings(slug: string, enabled: boolean) {
  const demo = isDemoSlug(slug);
  return useQuery({
    queryKey: ["play-standings", slug],
    enabled,
    queryFn: () =>
      demo
        ? demoCall(() => demoStandingsFor(slug), 200)
        : apiFetch<{ items: PlayStanding[] }>(`/public/campaigns/${enc(slug)}/leaderboard`).then(
            (r) => r.items,
          ),
  });
}

function useRefresh(slug: string) {
  const qc = useQueryClient();
  return () => {
    for (const k of ["play-me", "play-standings"]) qc.invalidateQueries({ queryKey: [k, slug] });
  };
}

export function useJoin(slug: string) {
  const demo = isDemoSlug(slug);
  const refresh = useRefresh(slug);
  return useMutation({
    mutationFn: (v: JoinInput) =>
      demo
        ? demoCall(() => joinDemo(slug, v))
        : apiFetch<PlayerState>(`/public/campaigns/${enc(slug)}/join`, {
            method: "POST",
            body: JSON.stringify(v),
          }),
    onSuccess: refresh,
  });
}

export function useLeave(slug: string) {
  const refresh = useRefresh(slug);
  return useMutation({
    mutationFn: () => demoCall(() => leaveDemo(slug), 100),
    onSuccess: refresh,
  });
}

export function useVerify(slug: string) {
  const demo = isDemoSlug(slug);
  const refresh = useRefresh(slug);
  return useMutation({
    mutationFn: (v: VerifyInput) =>
      demo
        ? demoCall(() => verifyDemo(slug, v), 400)
        : apiFetch<VerifyResult>("/public/actions/verify", {
            method: "POST",
            body: JSON.stringify({ slug, ...v }),
          }),
    onSuccess: refresh,
  });
}

export function useClaimReward(slug: string) {
  const demo = isDemoSlug(slug);
  const refresh = useRefresh(slug);
  return useMutation({
    mutationFn: () =>
      demo
        ? demoCall(() => claimDemoReward(slug))
        : apiFetch<PlayerState>(`/public/campaigns/${enc(slug)}/reward-claim`, {
            method: "POST",
          }),
    onSuccess: refresh,
  });
}
