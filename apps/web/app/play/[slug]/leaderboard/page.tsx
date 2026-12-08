import { Suspense } from "react";
import type { Metadata } from "next";
import { PlayLeaderboardPage } from "@/components/play/leaderboard-page";

export const metadata: Metadata = { title: "Leaderboard" };

export default function Page() {
  return (
    <Suspense>
      <PlayLeaderboardPage />
    </Suspense>
  );
}
