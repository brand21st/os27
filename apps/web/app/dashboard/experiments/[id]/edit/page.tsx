import { Suspense } from "react";
import type { Metadata } from "next";
import { EditExperiment } from "@/components/dashboard/experiments/experiment-form";

export const metadata: Metadata = { title: "Edit experiment" };

export default function Page() {
  return (
    // Reads route params and the workspace (demo mode and organisation) on the client.
    <Suspense>
      <EditExperiment />
    </Suspense>
  );
}
