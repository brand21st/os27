import { Suspense } from "react";
import type { Metadata } from "next";
import { LeaderboardBuilder } from "@/components/dashboard/leaderboards/leaderboard-builder";

export const metadata: Metadata = { title: "Edit leaderboard" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <LeaderboardBuilder />
    </Suspense>
  );
}
