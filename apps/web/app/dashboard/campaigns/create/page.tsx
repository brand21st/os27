import { Suspense } from "react";
import type { Metadata } from "next";
import { CampaignWizard } from "@/components/dashboard/campaigns/campaign-wizard";

export const metadata: Metadata = { title: "Create campaign" };

export default function CreateCampaign() {
  return (
    // The wizard reads ?template= with useSearchParams, which needs a Suspense boundary.
    <Suspense>
      <CampaignWizard />
    </Suspense>
  );
}
