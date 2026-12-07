import { Suspense } from "react";
import type { Metadata } from "next";
import { ChallengeBuilder } from "@/components/dashboard/challenges/challenge-builder";

export const metadata: Metadata = { title: "Create challenge" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <ChallengeBuilder />
    </Suspense>
  );
}
