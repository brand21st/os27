import { Suspense } from "react";
import type { Metadata } from "next";
import { NewExperiment } from "@/components/dashboard/experiments/experiment-form";

export const metadata: Metadata = { title: "New experiment" };

export default function Page() {
  return (
    // Reads the workspace (demo mode and organisation) on the client.
    <Suspense>
      <NewExperiment />
    </Suspense>
  );
}
