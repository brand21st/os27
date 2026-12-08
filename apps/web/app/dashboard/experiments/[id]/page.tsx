import { Suspense } from "react";
import type { Metadata } from "next";
import { ExperimentDetail } from "@/components/dashboard/experiments/experiment-detail";

export const metadata: Metadata = { title: "Experiment" };

export default function Page() {
  return (
    // Reads route params and the workspace (demo mode and organisation) on the client.
    <Suspense>
      <ExperimentDetail />
    </Suspense>
  );
}
