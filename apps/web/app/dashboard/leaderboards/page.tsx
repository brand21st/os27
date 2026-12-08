import { Suspense } from "react";
import type { Metadata } from "next";
import { LeaderboardsPage } from "@/components/dashboard/leaderboards/leaderboards-page";

export const metadata: Metadata = { title: "Leaderboards" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <LeaderboardsPage />
    </Suspense>
  );
}
