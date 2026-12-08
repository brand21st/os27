import { Suspense } from "react";
import type { Metadata } from "next";
import { LeaderboardDetail } from "@/components/dashboard/leaderboards/leaderboard-detail";

export const metadata: Metadata = { title: "Leaderboard" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <LeaderboardDetail />
    </Suspense>
  );
}
