"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  Achievement,
  AchievementInputParsed,
  GameOverview,
  GameSettings,
  GameSettingsInput,
  GameSettingsInputParsed,
} from "./contracts";
import {
  type AchievementAction,
  demoAchievementAction,
  demoAchievements,
  demoGameOverview,
  demoGameSettings,
  saveDemoAchievement,
  saveDemoGameSettings,
} from "./demo-gamification";

export type { AchievementAction };

/*
 * API (served):
 *   GET /gamification/overview      GET|PUT /gamification/settings   (levels, XP rules, daily cap)
 *   GET /achievements   POST /achievements   PATCH /achievements/:id
 *   POST /achievements/:id/retire | /restore      DELETE /achievements/:id (never earned)
 * XP and badges are awarded only by the database, in the same transaction as the verified
 * activity that earned them. XP never goes down; saving the levels re-levels people from their
 * XP. Hunt and contest sources stay at 0 until those modules record play.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };
const demoCall = <T>(fn: () => T) => new Promise<T>((r) => r(fn())).then((v) => delay(v));

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgId: org?.id ?? "", orgKey: demo ? (org?.id ?? "demo") : "live" };
}

export function settingsToInput(s: GameSettings): GameSettingsInput {
  // Nothing saved yet: two empty rows to fill in, so the form starts valid in shape.
  const levels = s.levels.length
    ? s.levels.map((l) => ({ id: l.id, name: l.name, xp: l.xp, perkId: l.perk?.id ?? "" }))
    : [
        { name: "", xp: 0, perkId: "" },
        { name: "", xp: 100, perkId: "" },
      ];
  return {
    levels,
    xp: { ...s.xp },
    dailyCap: s.dailyCap === null ? "" : String(s.dailyCap),
  };
}

/* ---------- Queries ---------- */

export function useGameOverview() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["game-overview", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoGameOverview(orgId))
        : apiFetch<GameOverview>("/gamification/overview"),
  });
}

export function useGameSettings() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["game-settings", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoGameSettings(orgId))
        : apiFetch<GameSettings>("/gamification/settings"),
  });
}

export function useAchievements() {
  const { demo, orgId, orgKey } = useMode();
  return useQuery({
    queryKey: ["achievements", orgKey],
    queryFn: () =>
      demo
        ? demoCall(() => demoAchievements(orgId))
        : apiFetch<{ items: Achievement[] }>("/achievements").then((r) => r.items),
  });
}

/* ---------- Mutations ---------- */

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["game-overview", "game-settings", "achievements", "audit-log"])
      qc.invalidateQueries({ queryKey: [k] });
  };
}

export function useSaveGameSettings() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: GameSettingsInputParsed) =>
      demo
        ? demoCall(() => saveDemoGameSettings(orgId, input))
        : apiFetch<GameSettings>("/gamification/settings", {
            method: "PUT",
            body: JSON.stringify(input),
          }),
    onSuccess: () => {
      invalidate();
      toast.success("Levels and XP rules saved", demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the levels", { description: e.message }),
  });
}

export function useSaveAchievement() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: AchievementInputParsed }) =>
      demo
        ? demoCall(() => saveDemoAchievement(orgId, input, id))
        : apiFetch<Achievement>(id ? `/achievements/${encodeURIComponent(id)}` : "/achievements", {
            method: id ? "PATCH" : "POST",
            body: JSON.stringify(input),
          }),
    onSuccess: (b, v) => {
      invalidate();
      toast.success(v.id ? `${b.name} saved` : `${b.name} created`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("Couldn’t save the achievement", { description: e.message }),
  });
}

const DONE: Record<AchievementAction, string> = {
  retire: "retired",
  restore: "restored",
  delete: "deleted",
};

export function useAchievementAction() {
  const { demo, orgId } = useMode();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: AchievementAction }) => {
      const path = `/achievements/${encodeURIComponent(id)}`;
      return demo
        ? demoCall(() => demoAchievementAction(orgId, id, action))
        : action === "delete"
          ? apiFetch<Achievement>(path, { method: "DELETE" })
          : apiFetch<Achievement>(`${path}/${action}`, { method: "POST" });
    },
    onSuccess: (b, v) => {
      invalidate();
      toast.success(`${b.name} ${DONE[v.action]}`, demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error("That didn’t work", { description: e.message }),
  });
}
