import { Suspense } from "react";
import type { Metadata } from "next";
import { ExperimentsPage } from "@/components/dashboard/experiments/experiments-page";

export const metadata: Metadata = { title: "A/B Experiments" };

export default function Page() {
  return (
    // Reads the workspace (demo mode and organisation) on the client.
    <Suspense>
      <ExperimentsPage />
    </Suspense>
  );
}
