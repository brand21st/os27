import { Suspense } from "react";
import type { Metadata } from "next";
import { GamificationOverview } from "@/components/dashboard/gamification/overview";

export const metadata: Metadata = { title: "Gamification" };

export default function Page() {
  return (
    // Reads the workspace (demo mode and organisation) on the client.
    <Suspense>
      <GamificationOverview />
    </Suspense>
  );
}
