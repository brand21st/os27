import { Suspense } from "react";
import type { Metadata } from "next";
import { WorkflowDetail } from "@/components/dashboard/automations/workflow-detail";

export const metadata: Metadata = { title: "Workflow" };

export default function Page() {
  return (
    // Reads route params, the ?view= section and the workspace on the client.
    <Suspense>
      <WorkflowDetail />
    </Suspense>
  );
}
