"use client";

import { useWorkspace } from "@/components/dashboard/workspace-context";

/**
 * Write capabilities that the live API supports today. Each flag flips to `true` when the
 * matching NestJS endpoint ships. While a flag is false, the action is shown disabled with
 * the milestone it is waiting for — never as a button that pretends to work.
 */
export const LIVE_WRITES = {
  campaigns: { live: true, milestone: "M4" },
  flows: { live: true, milestone: "Flows" },
  recommendations: { live: true, milestone: "M6" },
  businesses: { live: true, milestone: "M3" },
  locations: { live: true, milestone: "M3" },
  qr: { live: true, milestone: "M4" },
  hunts: { live: false, milestone: "M4" },
  rewards: { live: true, milestone: "M5" },
  loyalty: { live: true, milestone: "M5" },
  coupons: { live: true, milestone: "M5" },
  /** Coupon QR codes open the customer coupon page in the festival app, not built yet. */
  couponQr: { live: false, milestone: "M7" },
  customers: { live: true, milestone: "M3" },
  team: { live: true, milestone: "M3" },
  settings: { live: true, milestone: "M3" },
  billing: { live: true, milestone: "M6" },
  integrations: { live: true, milestone: "M6" },
  festival: { live: false, milestone: "M7" },
  contests: { live: true, milestone: "M6" },
  challenges: { live: true, milestone: "M6" },
  leaderboards: { live: true, milestone: "M6" },
  gamification: { live: true, milestone: "M6" },
  sponsors: { live: true, milestone: "M6" },
  intelligence: { live: true, milestone: "M6" },
  automations: { live: true, milestone: "M6" },
  experiments: { live: true, milestone: "M6" },
  counter: { live: true, milestone: "M5" },
  judging: { live: true, milestone: "M6" },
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
