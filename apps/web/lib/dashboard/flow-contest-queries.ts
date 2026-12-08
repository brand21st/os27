"use client";

import { contestPorts, type FlowGraph } from "@engage/flows";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import {
  type DemoContestJudging,
  demoContestKey,
  demoJourneys,
  readDemoContests,
} from "./flow-journeys";

// Judging a flow's contest step (phase 13): its entries, shortlisting and placing them, and
// announcing the results. Demo mode keeps the organiser's calls in this browser and replays them
// through the demo journeys. (The separate Contests module uses contest-queries.ts.)

/** Matches `ContestView` in apps/api/src/flows/flows.service.ts. */
export interface ContestView {
  nodeId: string;
  title: string;
  prompt: string;
  closesAt: string | null;
  closed: boolean;
  placings: { id: string; label: string }[];
  announced: { at: string; entries: number; placed: number } | null;
  canSeeEntries: boolean;
  entries: {
    id: string;
    participant: string;
    text: string;
    shortlisted: boolean;
    place: string | null;
    createdAt: string;
  }[];
}

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "demo" };
}

function demoGraph(orgId: string, campaignId: string): FlowGraph | null {
  try {
    const raw = window.localStorage.getItem(`engage-demo-flow:${orgId}:${campaignId}`);
    return raw ? (JSON.parse(raw) as { graph: FlowGraph }).graph : null;
  } catch {
    return null;
  }
}

function demoContest(orgId: string, campaignId: string, nodeId: string): ContestView {
  const node = demoGraph(orgId, campaignId)?.nodes.find(
    (n) => n.id === nodeId && n.type === "engagement.contest",
  );
  if (!node)
    throw new ApiError("validation", "No contest step with that id.", 404, "CONTEST_NOT_FOUND");
  const judging = readDemoContests(orgId, campaignId)[nodeId];
  const entries = demoJourneys(orgId, campaignId)?.contests[nodeId] ?? [];
  const closesAt = String(node.config.closesAt ?? "") || null;
  const calls = entries.map((e) => judging?.judged[e.id]);
  return {
    nodeId,
    title: node.label || String(node.config.title ?? "") || "Contest",
    prompt: String(node.config.prompt ?? ""),
    closesAt,
    closed: !!closesAt && Date.parse(closesAt) <= Date.now(),
    placings: contestPorts(node.config).filter((p) => p.id.startsWith("place")),
    announced: judging?.announcedAt
      ? {
          at: judging.announcedAt,
          entries: entries.length,
          placed: calls.filter((x) => x?.place).length,
        }
      : null,
    canSeeEntries: true,
    entries: entries.map((e, i) => ({
      ...e,
      shortlisted: !!(calls[i]?.shortlisted || calls[i]?.place),
      place: calls[i]?.place ?? null,
    })),
  };
}

function writeDemoJudging(
  orgId: string,
  campaignId: string,
  nodeId: string,
  change: (j: DemoContestJudging) => DemoContestJudging,
) {
  const all = readDemoContests(orgId, campaignId);
  all[nodeId] = change(all[nodeId] ?? { judged: {}, announcedAt: null });
  window.localStorage.setItem(demoContestKey(orgId, campaignId), JSON.stringify(all));
}

export function useContest(campaignId: string, nodeId: string | null) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["campaign-flow", orgKey, campaignId, "contest", nodeId],
    enabled: !!nodeId,
    queryFn: () =>
      demo
        ? Promise.resolve(demoContest(orgId, campaignId, nodeId!))
        : apiFetch<ContestView>(`/campaigns/${campaignId}/flow/contests/${nodeId}`),
  });
}

/** Shortlists or places one entry. A placing also shortlists it. */
export function useJudgeEntry(campaignId: string, nodeId: string) {
  const { demo, orgKey, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { entryId: string; shortlisted: boolean; place: string | null }) => {
      if (demo) {
        writeDemoJudging(orgId, campaignId, nodeId, (j) => {
          if (j.announcedAt) {
            throw new ApiError(
              "validation",
              "Results were already announced.",
              409,
              "CONTEST_ANNOUNCED",
            );
          }
          return {
            ...j,
            judged: {
              ...j.judged,
              [v.entryId]: { shortlisted: v.shortlisted || !!v.place, place: v.place },
            },
          };
        });
        return { id: v.entryId, shortlisted: v.shortlisted || !!v.place, place: v.place };
      }
      return apiFetch<{ id: string; shortlisted: boolean; place: string | null }>(
        `/campaigns/${campaignId}/flow/contests/${nodeId}/entries/${v.entryId}`,
        {
          method: "PUT",
          body: JSON.stringify({ shortlisted: v.shortlisted, place: v.place }),
        },
      );
    },
    onSuccess: (r) => {
      qc.setQueryData<ContestView>(
        ["campaign-flow", orgKey, campaignId, "contest", nodeId],
        (old) =>
          old && {
            ...old,
            entries: old.entries.map((e) =>
              e.id === r.id ? { ...e, shortlisted: r.shortlisted, place: r.place } : e,
            ),
          },
      );
      void qc.invalidateQueries({ queryKey: ["campaign-flow", orgKey, campaignId, "stats"] });
    },
    onError: (e) => toast.error("Couldn’t save that", { description: e.message }),
  });
}

/** Announces the results: every entrant takes their placing's path, or "Not placed". */
export function useAnnounceContest(campaignId: string, nodeId: string) {
  const { demo, orgKey, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<{ entries: number; placed: number }> => {
      if (demo) {
        const view = demoContest(orgId, campaignId, nodeId);
        if (!view.closed) {
          throw new ApiError("validation", "Entries haven’t closed yet.", 409, "CONTEST_OPEN");
        }
        if (view.announced) {
          throw new ApiError(
            "validation",
            "Results were already announced.",
            409,
            "CONTEST_ANNOUNCED",
          );
        }
        writeDemoJudging(orgId, campaignId, nodeId, (j) => ({
          ...j,
          announcedAt: new Date().toISOString(),
        }));
        return {
          entries: view.entries.length,
          placed: view.entries.filter((e) => e.place).length,
        };
      }
      return apiFetch(`/campaigns/${campaignId}/flow/contests/${nodeId}/announce`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["campaign-flow", orgKey, campaignId] });
      toast.success("Results announced", {
        description: `${r.placed} of ${r.entries} ${r.entries === 1 ? "entry" : "entries"} placed. Each entrant’s journey moves on.`,
      });
    },
    onError: (e) => toast.error("Couldn’t announce the results", { description: e.message }),
  });
}
