"use client";

import {
  type FlowDiff,
  type FlowGraph,
  type FlowIssue,
  starterFlow,
  validateFlow,
} from "@engage/flows";
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import { demoNetworkSnapshot } from "./network-queries";
import { useRewards } from "./reward-queries";

/** Matches `FlowView` in apps/api/src/flows/flows.service.ts. */
export interface CampaignFlow {
  campaignId: string;
  revision: number;
  publishedVersion: number | null;
  hasUnpublishedChanges: boolean;
  graph: FlowGraph;
  issues: FlowIssue[];
  publishable: boolean;
  updatedAt: string | null;
}

export type StepCounts = { waiting: number; passed: number; completed: number; failed: number };
export type MessageCounts = {
  queued: number;
  sent: number;
  failed: number;
  skipped: number;
  optedOut: number;
  /** Sent with the log-only test sender: nobody received them. */
  testOnly: number;
};
export type RewardCounts = { unlocked: number; unavailable: number; redeemed?: number };

/** Matches `FlowInsights` in apps/api/src/flows/flows.service.ts. Counts only. */
export interface FlowStats {
  measured: boolean;
  journeys: { total: number; active: number; completed: number; failed: number };
  nodes: Record<string, StepCounts>;
  messages: Record<string, MessageCounts>;
  rewards: Record<string, RewardCounts>;
  /** A/B test steps: journeys per variant path and how many of them completed. */
  variants?: Record<string, Record<string, VariantCounts>>;
  /** AI steps: per option, journeys that took it, completions, and how many the AI chose. */
  ai?: Record<string, Record<string, AiOptionCounts>>;
  /** "Generate code" steps: codes created (phase 9). */
  codes?: Record<string, number>;
  /** Revenue recorded by "Track revenue" steps, per currency (phase 9). */
  revenue?: { currency: string; amount: number; journeys: number }[];
  /** "Track engagement" steps: journeys that recorded each name (phase 10). */
  engagement?: { name: string; journeys: number }[];
  /** "Webhook request" steps: calls per step (phase 10). */
  webhooks?: Record<string, WebhookCallCounts>;
  /** Form steps: answers and counts of closed answers, keyed `question=value` (phase 11). */
  forms?: Record<string, FormCounts>;
  /** Journeys started from the tracked link (phase 11). */
  linkClicks?: number;
  /** Game steps: plays, plays without a prize and prizes won per prize id (phase 12). */
  games?: Record<string, GameCounts>;
  /** Location checks: nearby and not nearby (phase 12). */
  locations?: Record<string, { near: number; far: number }>;
  /** WhatsApp OTP steps: codes asked for, delivered, verified, failed, test-only (phase 13). */
  otp?: Record<string, OtpCounts>;
  /** Contest steps: entries, shortlisted, placed, results announced (phase 13). */
  contests?: Record<string, ContestCounts>;
  /** Referral steps: invite links made and friends who joined (phase 13). */
  referrals?: Record<string, { links: number; friends: number }>;
}

export type OtpCounts = {
  codes: number;
  sent: number;
  verified: number;
  failed: number;
  testOnly: number;
};

export type ContestCounts = {
  entries: number;
  shortlisted: number;
  placed: number;
  announced: boolean;
};

export type GameCounts = { plays: number; lost: number; prizes: Record<string, number> };

export type FormCounts = {
  responses: number;
  passed: number;
  avgScore: number | null;
  tally: Record<string, number>;
};

export type WebhookCallCounts = { delivered: number; failed: number; pending: number };

export type AiOptionCounts = { entered: number; completed: number; byAi: number };

export type VariantCounts = { entered: number; completed: number };

/** Matches `SegmentStats` in apps/api/src/flows/flows.service.ts. */
export interface SegmentStats {
  /** Groups smaller than this are suppressed. */
  minGroup: number;
  items: {
    segmentId: string;
    name: string;
    suppressed: boolean;
    journeys: number | null;
    completed: number | null;
  }[];
}

/* ---------- demo mode: the draft lives in this browser only ---------- */

interface DemoFlow {
  revision: number;
  publishedVersion: number | null;
  publishedRevision: number | null;
  graph: FlowGraph;
  updatedAt: string;
}

const demoKey = (orgId: string, id: string) => `engage-demo-flow:${orgId}:${id}`;

function readDemo(orgId: string, id: string): DemoFlow | null {
  try {
    const raw = window.localStorage.getItem(demoKey(orgId, id));
    return raw ? (JSON.parse(raw) as DemoFlow) : null;
  } catch {
    return null;
  }
}

function demoView(id: string, d: DemoFlow | null): CampaignFlow {
  const graph = d?.graph ?? starterFlow();
  const publish = validateFlow(graph, { forPublish: true });
  return {
    campaignId: id,
    revision: d?.revision ?? 0,
    publishedVersion: d?.publishedVersion ?? null,
    hasUnpublishedChanges: !d || d.publishedRevision !== d.revision,
    graph: validateFlow(graph).graph ?? graph,
    issues: publish.issues,
    publishable: publish.ok && !!d,
    updatedAt: d?.updatedAt ?? null,
  };
}

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "demo" };
}

/* ---------- hooks ---------- */

export function useCampaignFlow(id: string | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign-flow", orgKey, id],
    enabled: !!id,
    // The editor owns the draft once loaded; don't refetch under the user's hands.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    queryFn: () =>
      demo
        ? Promise.resolve(demoView(id!, readDemo(orgId, id!)))
        : apiFetch<CampaignFlow>(`/campaigns/${id}/flow`),
  });
}

export function useSaveFlow(id: string) {
  const { demo, orgKey, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { revision: number; graph: FlowGraph }): Promise<CampaignFlow> => {
      if (!demo) {
        return apiFetch<CampaignFlow>(`/campaigns/${id}/flow`, {
          method: "PUT",
          body: JSON.stringify(v),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const current = readDemo(orgId, id);
      if ((current?.revision ?? 0) !== v.revision) {
        throw new ApiError(
          "validation",
          "This flow was saved in another tab. Reload to see it.",
          409,
          "FLOW_REVISION_CONFLICT",
        );
      }
      const next: DemoFlow = {
        revision: v.revision + 1,
        publishedVersion: current?.publishedVersion ?? null,
        publishedRevision: current?.publishedRevision ?? null,
        graph: v.graph,
        updatedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(demoKey(orgId, id), JSON.stringify(next));
      return demoView(id, next);
    },
    onSuccess: (flow) => qc.setQueryData(["campaign-flow", orgKey, id], flow),
  });
}

export function usePublishFlow(id: string) {
  const { demo, orgKey, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (revision: number): Promise<CampaignFlow & { version: number }> => {
      if (!demo) {
        return apiFetch(`/campaigns/${id}/flow/publish`, {
          method: "POST",
          body: JSON.stringify({ revision }),
          headers: { "Idempotency-Key": crypto.randomUUID() },
        });
      }
      const current = readDemo(orgId, id);
      if (!current || current.revision !== revision) {
        throw new ApiError(
          "validation",
          "Save the flow before publishing it.",
          409,
          "FLOW_REVISION_CONFLICT",
        );
      }
      const check = validateFlow(current.graph, { forPublish: true });
      if (!check.ok) {
        throw new ApiError(
          "validation",
          "The flow has problems to fix first.",
          422,
          "FLOW_INVALID",
          undefined,
          {
            issues: check.issues,
          },
        );
      }
      const next = {
        ...current,
        publishedVersion: (current.publishedVersion ?? 0) + 1,
        publishedRevision: revision,
      };
      window.localStorage.setItem(demoKey(orgId, id), JSON.stringify(next));
      return { ...demoView(id, next), version: next.publishedVersion };
    },
    onSuccess: (flow) => {
      qc.setQueryData(["campaign-flow", orgKey, id], flow);
      void qc.invalidateQueries({ queryKey: ["campaign-flow", orgKey, id, "stats"] });
      void qc.invalidateQueries({ queryKey: ["campaign-flow", orgKey, id, "runs"] });
      toast.success(`Flow version ${flow.version} is live`, {
        description: demo
          ? "Demo mode — saved in this browser only."
          : "New participants start on this version. Journeys already running keep theirs.",
      });
    },
    onError: (e) => {
      const issues =
        e instanceof ApiError
          ? (e.details as { issues?: FlowIssue[] } | undefined)?.issues
          : undefined;
      toast.error("Couldn’t publish the flow", {
        description: issues?.length
          ? `${issues.filter((i) => i.level === "error").length} problem(s) to fix.`
          : e.message,
      });
    },
  });
}

/* ---------- AI flow design (live workspaces only; the API holds the key) ---------- */

export type AiFlowResult =
  | { kind: "questions"; questions: { id: string; question: string }[] }
  | {
      kind: "proposal";
      summary: string;
      graph: FlowGraph;
      issues: FlowIssue[];
      ok: boolean;
      diff?: FlowDiff;
    };

export function useFlowAiStatus() {
  const { demo, orgKey } = useMode();
  const query = useQuery({
    queryKey: ["flow-ai", orgKey],
    enabled: !demo,
    staleTime: 5 * 60_000,
    queryFn: () => apiFetch<{ available: boolean; model: string | null }>("/flow-ai"),
  });
  const available = !demo && query.data?.available === true;
  const reason = demo
    ? "AI design needs a signed-in workspace. It isn’t part of demo mode."
    : query.isPending
      ? "Checking whether AI is available…"
      : query.isError
        ? "Couldn’t reach the AI service."
        : !available
          ? "AI isn’t set up for this workspace yet."
          : undefined;
  return { available, reason, model: query.data?.model ?? null };
}

export function useGenerateFlow(id: string) {
  return useMutation({
    mutationFn: (v: { brief: string; answers?: { question: string; answer: string }[] }) =>
      apiFetch<AiFlowResult>(`/campaigns/${id}/flow/ai/generate`, {
        method: "POST",
        body: JSON.stringify(v),
      }),
  });
}

export function useEditFlowWithAi(id: string) {
  return useMutation({
    mutationFn: (v: { instruction: string; graph: FlowGraph }) =>
      apiFetch<AiFlowResult>(`/campaigns/${id}/flow/ai/edit`, {
        method: "POST",
        body: JSON.stringify(v),
      }),
  });
}

/* ---------- pickers for step settings ---------- */

export interface StepOption {
  id: string;
  name: string;
  detail: string;
  /** False when the step would be recorded as "unavailable" (paused, draft, …). */
  usable: boolean;
  /** Rewards: the reward's type (`discount_coupon`, `physical_gift`, …). */
  kind?: string;
}

/**
 * Demo records use short ids ("r-coffee"); flow settings need UUIDs. This maps a demo id to a
 * stable, valid UUID so demo drafts validate like real ones. Demo only.
 */
export function demoUuid(id: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const ch of id) {
    h1 = Math.imul(h1 ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ch.charCodeAt(0), 0x811c9dc5) >>> 0;
  }
  const hex = (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 12);
  return `00000000-0000-4000-8000-${hex}`;
}

/** The organization's rewards for the reward-unlock step (archived ones left out). */
export function useRewardOptions() {
  const { demo } = useMode();
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  const options = useMemo<StepOption[] | undefined>(
    () =>
      rewards.data
        ?.filter((r) => r.status !== "archived")
        .map((r) => ({
          id: demo ? demoUuid(r.id) : r.id,
          name: r.name,
          detail: r.status === "active" ? r.type.replaceAll("_", " ") : r.status,
          usable: r.status === "active",
          kind: r.type,
        })),
    [rewards.data, demo],
  );
  return { options, isPending: rewards.isPending, isError: rewards.isError };
}

interface CheckpointRow {
  id: string;
  name: string;
  status: string;
  location: { name: string };
  business: { name: string };
}

/** The campaign's checkpoints for check-in steps. Demo mode offers its places. */
export function useCheckpointOptions(campaignId: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign-checkpoints", orgKey, campaignId],
    queryFn: async (): Promise<StepOption[]> => {
      if (demo) {
        return demoNetworkSnapshot(orgId)
          .locations.filter((l) => l.campaigns.some((c) => c.id === campaignId))
          .map((l) => ({
            id: demoUuid(l.id),
            name: l.name,
            detail: l.businessName,
            usable: l.status === "active",
          }));
      }
      const r = await apiFetch<{ items: CheckpointRow[] }>(`/campaigns/${campaignId}/checkpoints`);
      return r.items.map((c) => ({
        id: c.id,
        name: c.name,
        detail: `${c.business.name} · ${c.location.name}`,
        usable: c.status === "active",
      }));
    },
  });
}

/* ---------- phase 8: manual starts and the journey webhook (live workspaces only) ---------- */

/** Matches `WebhookKeyView` in apps/api/src/flows/flows.service.ts. */
export interface WebhookKey {
  configured: boolean;
  hint: string | null;
  createdAt: string | null;
  /** Path under the API base URL. */
  path: string;
}

/** Starts the live journey for everyone who joined and hasn't started it, or one segment. */
export function useStartJourneys(id: string) {
  const { orgKey } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (segmentId: string | null) =>
      apiFetch<{ queued: number }>(`/campaigns/${id}/flow/start`, {
        method: "POST",
        body: JSON.stringify(segmentId ? { segmentId } : {}),
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
    onSuccess: ({ queued }) => {
      void qc.invalidateQueries({ queryKey: ["campaign-flow", orgKey, id, "stats"] });
      void qc.invalidateQueries({ queryKey: ["campaign-flow", orgKey, id, "runs"] });
      toast.success(
        queued === 0
          ? "Everyone has already started"
          : `Starting ${queued.toLocaleString()} journey${queued === 1 ? "" : "s"}`,
        {
          description:
            queued === 0
              ? "Only people who joined and haven’t started this journey are added."
              : "They appear under Journeys within a few seconds.",
        },
      );
    },
    onError: (e) => toast.error("Couldn’t start the journey", { description: e.message }),
  });
}

export function useWebhookKey(id: string) {
  const { demo, orgKey } = useMode();
  return useQuery({
    queryKey: ["campaign-flow", orgKey, id, "webhook"],
    enabled: !demo,
    queryFn: () => apiFetch<WebhookKey>(`/campaigns/${id}/flow/webhook`),
  });
}

/** Creates a new key (the old one stops working). The key is in the result only. */
export function useCreateWebhookKey(id: string) {
  const { orgKey } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<WebhookKey & { key: string }>(`/campaigns/${id}/flow/webhook/key`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
    onSuccess: (created) => {
      const view: WebhookKey = {
        configured: created.configured,
        hint: created.hint,
        createdAt: created.createdAt,
        path: created.path,
      };
      // The key itself stays out of the query cache.
      qc.setQueryData(["campaign-flow", orgKey, id, "webhook"], view);
    },
    onError: (e) => toast.error("Couldn’t create a key", { description: e.message }),
  });
}

/* ---------- phase 10: signing secret for Webhook request steps, AI content drafts ---------- */

/** Matches `SigningSecretView` in apps/api/src/flows/flows.service.ts. */
export interface SigningSecret {
  configured: boolean;
  hint: string | null;
  createdAt: string | null;
}

export function useSigningSecret(id: string) {
  const { demo, orgKey } = useMode();
  return useQuery({
    queryKey: ["campaign-flow", orgKey, id, "signing-secret"],
    enabled: !demo,
    queryFn: () => apiFetch<SigningSecret>(`/campaigns/${id}/flow/signing-secret`),
  });
}

/** Creates a new signing secret (the old one stops working). The secret is in the result only. */
export function useCreateSigningSecret(id: string) {
  const { orgKey } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<SigningSecret & { secret: string }>(`/campaigns/${id}/flow/signing-secret`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
    onSuccess: (created) => {
      const view: SigningSecret = {
        configured: created.configured,
        hint: created.hint,
        createdAt: created.createdAt,
      };
      // The secret itself stays out of the query cache.
      qc.setQueryData(["campaign-flow", orgKey, id, "signing-secret"], view);
    },
    onError: (e) => toast.error("Couldn’t create a signing secret", { description: e.message }),
  });
}

export interface ContentDraft {
  subject: string;
  body: string;
  model: string | null;
}

/** Asks AI to draft an AI content step's message. Nothing is saved or sent. */
export function useDraftContent(id: string) {
  return useMutation({
    mutationFn: (v: { channel: "sms" | "email" | "push"; brief: string }) =>
      apiFetch<ContentDraft>(`/campaigns/${id}/flow/ai/content`, {
        method: "POST",
        body: JSON.stringify(v),
      }),
  });
}
