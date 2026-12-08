"use client";

import { useWorkspace } from "@/components/dashboard/workspace-context";

/**
 * Write capabilities that the live API supports today. Each flag flips to `true` when the
 * matching NestJS endpoint ships. While a flag is false, the action is shown disabled with
 * the milestone it is waiting for — never as a button that pretends to work.
 */
export const LIVE_WRITES = {
  campaigns: { live: false, milestone: "M4" },
  flows: { live: true, milestone: "Flows" },
  recommendations: { live: false, milestone: "Later" },
  businesses: { live: false, milestone: "M3" },
  locations: { live: false, milestone: "M3" },
  qr: { live: false, milestone: "M4" },
  hunts: { live: false, milestone: "M4" },
  rewards: { live: false, milestone: "M5" },
  loyalty: { live: false, milestone: "M5" },
  coupons: { live: false, milestone: "M5" },
  customers: { live: false, milestone: "M3" },
  team: { live: false, milestone: "M3" },
  settings: { live: false, milestone: "M3" },
  billing: { live: false, milestone: "Later" },
  integrations: { live: false, milestone: "Later" },
  festival: { live: false, milestone: "M7" },
  contests: { live: false, milestone: "Later" },
  challenges: { live: false, milestone: "Later" },
  leaderboards: { live: false, milestone: "M6" },
  gamification: { live: false, milestone: "Later" },
  sponsors: { live: false, milestone: "M6" },
  intelligence: { live: false, milestone: "Later" },
  automations: { live: false, milestone: "Later" },
  experiments: { live: false, milestone: "Later" },
  counter: { live: false, milestone: "M5" },
  judging: { live: false, milestone: "Later" },
  platform: { live: false, milestone: "Later" },
} as const;

export type WriteCapability = keyof typeof LIVE_WRITES;

export function useCanWrite(cap: WriteCapability): { allowed: boolean; reason?: string } {
  const { demo } = useWorkspace();
  if (demo || LIVE_WRITES[cap].live) return { allowed: true };
  return {
    allowed: false,
    reason: `Available once the API ships this action (${LIVE_WRITES[cap].milestone}). Turn on demo mode to try it.`,
  };
}
