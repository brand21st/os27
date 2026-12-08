import { Suspense } from "react";
import type { Metadata } from "next";
import { FlowEditorPage } from "@/components/dashboard/flows/flow-editor";

export const metadata: Metadata = { title: "Journey flow" };

export default function CampaignFlowPage() {
  return (
    // The editor reads the campaign id on the client.
    <Suspense>
      <FlowEditorPage />
    </Suspense>
  );
}
