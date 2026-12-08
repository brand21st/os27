import { Suspense } from "react";
import type { Metadata } from "next";
import { GamificationLevels } from "@/components/dashboard/gamification/levels";

export const metadata: Metadata = { title: "Levels and XP" };

export default function Page() {
  return (
    // Reads the workspace (demo mode and organisation) on the client.
    <Suspense>
      <GamificationLevels />
    </Suspense>
  );
}
