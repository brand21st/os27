"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import type {
  HuntAiPlan,
  HuntAiPlanRequest,
  HuntInput,
  HuntInputParsed,
  HuntStatus,
  LeaderboardEntry,
  TreasureHunt,
} from "./contracts";
import { demoHuntPlan } from "./demo-hunt-ai";
import { DEMO_HUNTS, demoLeaderboard } from "./demo-hunts";
import { demoNetworkSnapshot } from "./network-queries";

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

const demoHunts: Record<string, TreasureHunt[]> = structuredClone(DEMO_HUNTS);

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

const today = () => new Date().toISOString().slice(0, 10);

/* ---------- Form <-> API ---------- */

export function huntToInput(h: TreasureHunt | null): HuntInput {
  return {
    name: h?.name ?? "",
    description: h?.description ?? "",
    startsAt: h?.startsAt ?? "",
    endsAt: h?.endsAt ?? "",
    businessIds: h?.businesses.map((b) => b.id) ?? [],
    checkpoints:
      h?.checkpoints.map((c) => ({
        id: c.id,
        kind: c.kind,
        name: c.name,
        clue: c.clue,
        points: c.points,
        locationId: c.location?.id ?? "",
        verification: c.verification,
        question: c.question ?? "",
        answer: c.answer ?? "",
      })) ?? [],
    rules: {
      order: h?.rules.order ?? "any",
      requireAll: (h?.rules.required ?? null) === null,
      required: h?.rules.required ?? Math.max(1, h?.checkpoints.length ?? 1),
      completionBonus: h?.rules.completionBonus ?? 100,
    },
    reward: {
      enabled: h?.reward.enabled ?? false,
      description: h?.reward.description ?? "",
      minCheckpoints: h?.reward.minCheckpoints ?? 1,
      limited: (h?.reward.quantity ?? null) !== null,
      quantity: h?.reward.quantity ?? 100,
    },
    leaderboard: h?.leaderboard ?? {
      enabled: true,
      rankBy: "points",
      visibility: "public",
      display: "nickname",
    },
  };
}

export function inputToPayload(i: HuntInputParsed) {
  return {
    name: i.name,
    description: i.description,
    startsAt: i.startsAt || null,
    endsAt: i.endsAt || null,
    businessIds: i.businessIds,
    checkpoints: i.checkpoints.map((c) => ({
      id: c.id,
      kind: c.kind,
      name: c.name,
      clue: c.clue,
      points: c.points,
      locationId: c.kind === "physical" ? c.locationId : null,
      verification: c.verification,
      question: c.kind === "digital" && c.verification === "quiz" ? c.question : null,
      answer: c.kind === "digital" ? c.answer : null,
    })),
    rules: {
      order: i.rules.order,
      required: i.rules.requireAll ? null : i.rules.required,
      completionBonus: i.rules.completionBonus,
    },
    reward: {
      enabled: i.reward.enabled,
      description: i.reward.description,
      minCheckpoints: i.reward.minCheckpoints,
      quantity: i.reward.limited ? i.reward.quantity : null,
    },
    leaderboard: i.leaderboard,
  };
}

/* ---------- Queries ---------- */

export function useHunts(params: { status: HuntStatus | "all"; q: string }) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["hunts", orgKey, params],
    queryFn: () => {
      if (!demo) {
        return apiFetch<{ items: TreasureHunt[] }>("/treasure-hunts", {
          query: {
            status: params.status === "all" ? undefined : params.status,
            q: params.q || undefined,
          },
        }).then((r) => r.items);
      }
      const q = params.q.toLowerCase();
      return delay(
        (demoHunts[orgId] ?? []).filter(
          (h) =>
            (params.status === "all" || h.status === params.status) &&
            (!q || h.name.toLowerCase().includes(q)),
        ),
      );
    },
    placeholderData: keepPreviousData,
  });
}

export function useHunt(id: string | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["hunt", orgKey, id],
    enabled: !!id,
    queryFn: () => {
      if (!demo) return apiFetch<TreasureHunt>(`/treasure-hunts/${encodeURIComponent(id!)}`);
      const h = demoHunts[orgId]?.find((x) => x.id === id);
      if (!h) throw new ApiError("not-implemented", "Treasure hunt not found", 404, "NOT_FOUND");
      return delay(structuredClone(h));
    },
  });
}

export function useHuntLeaderboard(hunt: TreasureHunt | undefined) {
  const { demo, orgKey } = useMode();
  return useQuery({
    queryKey: ["hunt-leaderboard", orgKey, hunt?.id],
    enabled: !!hunt && hunt.leaderboard.enabled && hunt.status !== "draft",
    queryFn: () => {
      if (!demo) {
        return apiFetch<{ items: LeaderboardEntry[] }>(
          `/treasure-hunts/${encodeURIComponent(hunt!.id)}/leaderboard`,
          { query: { limit: 10 } },
        ).then((r) => r.items);
      }
      return delay(demoLeaderboard(hunt!));
    },
  });
}

/* ---------- Mutations ---------- */

function demoBuild(orgId: string, i: HuntInputParsed, prev?: TreasureHunt): TreasureHunt {
  const net = demoNetworkSnapshot(orgId);
  const payload = inputToPayload(i);
  return {
    id: prev?.id ?? `h-${Date.now()}`,
    name: payload.name,
    description: payload.description,
    status: prev?.status ?? "draft",
    startsAt: payload.startsAt,
    endsAt: payload.endsAt,
    campaign: prev?.campaign ?? null,
    businesses: payload.businessIds.map((id) => ({
      id,
      name: net.businesses.find((b) => b.id === id)?.name ?? id,
    })),
    checkpoints: payload.checkpoints.map((c, n) => {
      const loc = c.locationId ? net.locations.find((l) => l.id === c.locationId) : null;
      return {
        id: c.id ?? `cp-${Date.now()}-${n}`,
        kind: c.kind,
        name: c.name,
        clue: c.clue,
        points: c.points,
        location: loc
          ? {
              id: loc.id,
              name: loc.name,
              businessId: loc.businessId,
              latitude: loc.latitude,
              longitude: loc.longitude,
            }
          : null,
        verification: c.verification,
        question: c.question,
        answer: c.answer,
        reached: prev?.checkpoints.find((p) => p.id === c.id)?.reached ?? null,
      };
    }),
    rules: payload.rules,
    reward: payload.reward,
    leaderboard: payload.leaderboard,
    stats: prev?.stats ?? { participants: null, completions: null, verifiedVisits: null },
    updatedAt: today(),
  };
}

function nextStatus(h: TreasureHunt, action: HuntAction): HuntStatus {
  switch (action) {
    case "publish":
      return h.startsAt && h.startsAt > today() ? "scheduled" : "active";
    case "pause":
      return "paused";
    case "resume":
      return "active";
    case "end":
      return "completed";
  }
}

export type HuntAction = "publish" | "pause" | "resume" | "end";
const ACTION_COPY: Record<HuntAction, string> = {
  publish: "Hunt published",
  pause: "Hunt paused",
  resume: "Hunt resumed",
  end: "Hunt ended",
};

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["hunts"] });
  qc.invalidateQueries({ queryKey: ["hunt"] });
  qc.invalidateQueries({ queryKey: ["hunt-leaderboard"] });
}

export function useSaveHunt() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      input,
      publish,
    }: {
      id?: string;
      input: HuntInputParsed;
      publish: boolean;
    }) => {
      if (!demo) {
        const saved = await apiFetch<TreasureHunt>(
          id ? `/treasure-hunts/${encodeURIComponent(id)}` : "/treasure-hunts",
          {
            method: id ? "PATCH" : "POST",
            body: JSON.stringify(inputToPayload(input)),
            headers: id ? undefined : { "Idempotency-Key": crypto.randomUUID() },
          },
        );
        if (!publish || saved.status !== "draft") return saved;
        return apiFetch<TreasureHunt>(`/treasure-hunts/${encodeURIComponent(saved.id)}/publish`, {
          method: "POST",
        });
      }
      const list = (demoHunts[orgId] ??= []);
      const prev = id ? list.find((h) => h.id === id) : undefined;
      if (id && !prev) throw new Error("Treasure hunt not found");
      const built = demoBuild(orgId, input, prev);
      if (publish && built.status === "draft") built.status = nextStatus(built, "publish");
      if (prev) Object.assign(prev, built);
      else list.unshift(built);
      return delay(structuredClone(built));
    },
    onSuccess: (h, v) => {
      invalidate(qc);
      const what =
        v.publish && h.status !== "draft" ? "published" : v.id ? "saved" : "saved as a draft";
      toast.success(`${h.name} ${what}`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the hunt", { description: e.message }),
  });
}

export function useHuntAction() {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: HuntAction }) => {
      if (!demo) {
        return apiFetch<TreasureHunt>(`/treasure-hunts/${encodeURIComponent(id)}/${action}`, {
          method: "POST",
        });
      }
      const h = demoHunts[orgId]?.find((x) => x.id === id);
      if (!h) throw new Error("Treasure hunt not found");
      h.status = nextStatus(h, action);
      return delay(structuredClone(h), 200);
    },
    onSuccess: (_h, v) => {
      invalidate(qc);
      toast.success(ACTION_COPY[v.action], demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Action failed", { description: e.message }),
  });
}

/** Read-only view of the demo hunts, for other demo stores (e.g. campaign links). */
export function demoHuntsSnapshot(orgId: string): readonly TreasureHunt[] {
  return demoHunts[orgId] ?? [];
}

/** Ask the AI planner for a full hunt plan. Nothing is saved; the plan fills the builder. */
export function useAiHuntPlan() {
  const { demo } = useMode();
  return useMutation({
    mutationFn: (req: HuntAiPlanRequest): Promise<HuntAiPlan> =>
      demo
        ? delay(demoHuntPlan(req), 1200)
        : apiFetch<HuntAiPlan>("/treasure-hunts/ai-plan", {
            method: "POST",
            body: JSON.stringify(req),
          }),
    onError: (e) =>
      toast.error("Couldn’t plan the hunt", {
        description:
          e instanceof ApiError && e.kind === "not-implemented"
            ? "AI planning isn’t available on this API yet."
            : e.message,
      }),
  });
}
