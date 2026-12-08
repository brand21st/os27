"use client";

import type { JourneyView } from "@engage/flows";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth/auth-context";
import { apiFetch } from "@/lib/dashboard/api";

// Visitor-facing API calls. None of them send an organization header: the API works out the
// organization from the campaign, reward or token.

export interface FestCheckpoint {
  id: string;
  name: string;
  points: number;
  location: { id: string; name: string; address: string | null };
  business: { id: string; name: string };
}

export interface FestCampaign {
  id: string;
  name: string;
  type: string;
  status: "scheduled" | "active" | "paused" | "completed";
  startsAt: string;
  endsAt: string;
  headline: string | null;
  accentColor: string | null;
  verification: "rotating_qr" | "merchant_confirm";
  requireMarketingConsent: boolean;
  maxVisitsPerCheckpoint: number;
  checkpoints: FestCheckpoint[];
  me: {
    joined: boolean;
    visits: { checkpointId: string; verifiedAt: string; points: number }[];
  } | null;
}

export interface FestReward {
  id: string;
  name: string;
  description: string;
  type: string;
  pointsCost: number;
  discount: { kind: "percent" | "amount"; value: number; minSpend: number | null } | null;
  pointsAmount: number | null;
  sponsor: string | null;
  fulfilment: string;
  available: number | null;
  redeemAt: { id: string; name: string }[];
  me: {
    eligible: boolean;
    claimed: number;
    limit: number;
    balance: number;
    rules: { type: string; required: number | null; current: number | null; met: boolean }[];
  } | null;
}

export interface FestClaim {
  id: string;
  organizationId: string;
  reward: { id: string; name: string; type: string };
  fulfilment: string;
  status: string;
  staffCode: string | null;
  pointsSpent: number;
  claimedAt: string;
  expiresAt: string;
  redeemedAt: string | null;
}

export interface FestWallet {
  organizationId: string;
  organizationName: string;
  balance: number;
  lifetimeEarned: number;
}

const customer = { org: null } as const;

export function useFestCampaign(id: string) {
  const { status } = useAuth();
  const signedIn = status === "signed-in";
  return useQuery({
    queryKey: ["fest", "campaign", id, signedIn],
    enabled: status !== "loading",
    queryFn: () =>
      apiFetch<FestCampaign>(
        signedIn ? `/me/campaigns/${id}` : `/public/campaigns/${id}`,
        customer,
      ),
  });
}

export function useFestRewards(campaignId: string) {
  const { status } = useAuth();
  const signedIn = status === "signed-in";
  return useQuery({
    queryKey: ["fest", "rewards", campaignId, signedIn],
    enabled: status !== "loading",
    queryFn: () =>
      apiFetch<{ items: FestReward[] }>(
        signedIn
          ? `/me/campaigns/${campaignId}/rewards`
          : `/public/campaigns/${campaignId}/rewards`,
        customer,
      ),
  });
}

/** The signed-in visitor's progress in the campaign's journey (null without a flow). */
export function useMyJourney(campaignId: string, joined: boolean) {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["fest", "journey", campaignId],
    enabled: status === "signed-in" && joined,
    queryFn: () =>
      apiFetch<{ journey: JourneyView | null }>(`/me/campaigns/${campaignId}/journey`, customer),
    // The worker moves journeys a moment after a visit is verified.
    refetchInterval: (q) => (q.state.data?.journey?.status === "in_progress" ? 15_000 : false),
  });
}

/** Answers the form the visitor's journey shows (phase 11). */
export function useAnswerForm(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { nodeId: string; answers: Record<string, unknown> }) =>
      apiFetch<{ status: "recorded"; score?: number; total?: number }>(
        `/me/campaigns/${campaignId}/journey/answers`,
        { ...customer, method: "POST", body: JSON.stringify(body) },
      ),
    // The worker moves the journey a moment later: look again shortly, then the card keeps
    // polling while the journey is in progress.
    onSuccess: () => {
      setTimeout(
        () => void qc.invalidateQueries({ queryKey: ["fest", "journey", campaignId] }),
        2_500,
      );
    },
  });
}

/** Looks at the journey again once the worker has had a moment to move it on. */
function refreshJourneySoon(qc: ReturnType<typeof useQueryClient>, campaignId: string) {
  setTimeout(() => void qc.invalidateQueries({ queryKey: ["fest", "journey", campaignId] }), 2_500);
}

/** Plays the spin-the-wheel or scratch card the journey waits at (phase 12). */
export function usePlayGame(campaignId: string) {
  return useMutation({
    mutationFn: (nodeId: string) =>
      apiFetch<{ status: "recorded"; won: boolean; prize: string | null }>(
        `/me/campaigns/${campaignId}/journey/play`,
        { ...customer, method: "POST", body: JSON.stringify({ nodeId }) },
      ),
  });
}

/** Refreshes the journey after a game's result has been shown. */
export function useRefreshJourney(campaignId: string) {
  const qc = useQueryClient();
  return () => refreshJourneySoon(qc, campaignId);
}

/** Shares a position once for the journey's location check (phase 12). Never stored. */
export function useCheckLocation(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { nodeId: string; latitude: number; longitude: number; accuracy: number }) =>
      apiFetch<{ status: "near" | "far"; distance?: number }>(
        `/me/campaigns/${campaignId}/journey/location`,
        { ...customer, method: "POST", body: JSON.stringify(body) },
      ),
    onSuccess: (r) => {
      if (r.status === "near") refreshJourneySoon(qc, campaignId);
    },
  });
}

/** Records that the visitor opened the campaign's tracked link (phase 11). */
export function useOpenTrackedLink(campaignId: string) {
  return useMutation({
    mutationFn: () =>
      apiFetch<{
        status: "started" | "already_started" | "not_link" | "not_joined";
        url: string | null;
      }>(`/me/campaigns/${campaignId}/journey/link`, { ...customer, method: "POST" }),
  });
}

/** Sends a WhatsApp code to the number the visitor typed (phase 13). */
export function useSendOtp(campaignId: string) {
  return useMutation({
    mutationFn: (body: { nodeId: string; phone: string }) =>
      apiFetch<{ status: "sent"; expiresAt: string; sendsLeft: number }>(
        `/me/campaigns/${campaignId}/journey/otp/send`,
        { ...customer, method: "POST", body: JSON.stringify(body) },
      ),
  });
}

/** Checks the WhatsApp code (phase 13). Verified or out of tries moves the journey on. */
export function useVerifyOtp(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { nodeId: string; code: string }) =>
      apiFetch<{
        status: "verified" | "wrong" | "failed" | "expired" | "no_code";
        attemptsLeft?: number;
      }>(`/me/campaigns/${campaignId}/journey/otp/verify`, {
        ...customer,
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: (r) => {
      if (r.status === "verified" || r.status === "failed") refreshJourneySoon(qc, campaignId);
    },
  });
}

/** Sends the visitor's contest entry (phase 13). */
export function useEnterContest(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { nodeId: string; text: string }) =>
      apiFetch<{ status: "recorded" }>(`/me/campaigns/${campaignId}/journey/contest`, {
        ...customer,
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => refreshJourneySoon(qc, campaignId),
  });
}

/** The visitor's own invite code for a referral step (phase 13), made on first ask. */
export function useReferralLink(campaignId: string, nodeId: string) {
  return useQuery({
    queryKey: ["fest", "referral", campaignId, nodeId],
    queryFn: () =>
      apiFetch<{ code: string; joined: number }>(`/me/campaigns/${campaignId}/journey/referral`, {
        ...customer,
        method: "POST",
        body: JSON.stringify({ nodeId }),
      }),
    staleTime: Infinity,
  });
}

/** Where a friend's invite code waits until they join (it survives the sign-in detour). */
export const referralKey = (campaignId: string) => `engage-ref:${campaignId}`;

export function useJoinCampaign(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (consents: string[]) => {
      let ref: string | null = null;
      try {
        ref = window.sessionStorage.getItem(referralKey(campaignId));
      } catch {
        // Storage blocked: join without the invite.
      }
      return apiFetch(`/campaigns/${campaignId}/join`, {
        ...customer,
        method: "POST",
        body: JSON.stringify(ref && /^[0-9a-f]{12}$/.test(ref) ? { consents, ref } : { consents }),
      });
    },
    onSuccess: () => {
      try {
        window.sessionStorage.removeItem(referralKey(campaignId));
      } catch {
        // Nothing to clear.
      }
      return qc.invalidateQueries({ queryKey: ["fest"] });
    },
  });
}

export function useVerifyVisit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      apiFetch<{ visitId: string; campaignId: string; checkpointId: string; points: number }>(
        "/visits/verify",
        { ...customer, method: "POST", body: JSON.stringify({ token }) },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fest"] }),
  });
}

export interface VisitClaim {
  id: string;
  campaignId?: string;
  status: "pending" | "confirmed" | "rejected" | "expired";
  shortCode: string;
  expiresAt: string;
}

export function useCreateVisitClaim() {
  return useMutation({
    mutationFn: (qrCode: string) =>
      apiFetch<VisitClaim>("/visit-claims", {
        ...customer,
        method: "POST",
        body: JSON.stringify({ qrCode }),
      }),
  });
}

export function useVisitClaim(id: string | undefined) {
  return useQuery({
    queryKey: ["fest", "visit-claim", id],
    enabled: !!id,
    queryFn: () => apiFetch<VisitClaim>(`/visit-claims/${id}`, customer),
    refetchInterval: (q) => (q.state.data?.status === "pending" ? 2500 : false),
  });
}

export function useClaimReward() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rewardId: string) =>
      apiFetch<{
        claim: { id: string; status: string };
        balance: number;
        redemptionToken: string | null;
        redeemUrl: string | null;
        staffCode: string | null;
      }>(`/rewards/${rewardId}/claim`, { ...customer, method: "POST", body: "{}" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fest"] }),
  });
}

export function useMyWallets() {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["fest", "wallets"],
    enabled: status === "signed-in",
    queryFn: () => apiFetch<{ items: FestWallet[] }>("/me/wallets", customer),
  });
}

export function useMyClaims() {
  const { status } = useAuth();
  return useQuery({
    queryKey: ["fest", "claims"],
    enabled: status === "signed-in",
    queryFn: () => apiFetch<{ items: FestClaim[] }>("/me/reward-claims", customer),
  });
}

export function useRotateClaimToken() {
  return useMutation({
    mutationFn: (claimId: string) =>
      apiFetch<{ redemptionToken: string; redeemUrl: string }>(
        `/me/reward-claims/${claimId}/token`,
        { ...customer, method: "POST", body: "{}" },
      ),
  });
}

export interface UnsubscribeResult {
  channel: "email" | "sms" | "whatsapp" | "push";
  organization: string;
  alreadyOptedOut: boolean;
}

/** One-click opt-out from a flow message's link. No sign-in: the link's token is the proof. */
export function useUnsubscribe() {
  return useMutation({
    mutationFn: (token: string) =>
      apiFetch<UnsubscribeResult>("/public/unsubscribe", {
        ...customer,
        method: "POST",
        body: JSON.stringify({ token }),
      }),
  });
}
