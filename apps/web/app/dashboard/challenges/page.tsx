import { Suspense } from "react";
import type { Metadata } from "next";
import { ChallengesPage } from "@/components/dashboard/challenges/challenges-page";

export const metadata: Metadata = { title: "Challenges" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <ChallengesPage />
    </Suspense>
  );
}
