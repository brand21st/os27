import { Suspense } from "react";
import type { Metadata } from "next";
import { GamificationAchievements } from "@/components/dashboard/gamification/achievements";

export const metadata: Metadata = { title: "Achievements" };

export default function Page() {
  return (
    // Reads the workspace (demo mode and organisation) on the client.
    <Suspense>
      <GamificationAchievements />
    </Suspense>
  );
}
