import { Suspense } from "react";
import type { Metadata } from "next";
import { ChallengeDetail } from "@/components/dashboard/challenges/challenge-detail";

export const metadata: Metadata = { title: "Challenge" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <ChallengeDetail />
    </Suspense>
  );
}
