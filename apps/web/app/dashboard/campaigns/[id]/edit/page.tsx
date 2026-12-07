import { Suspense } from "react";
import type { Metadata } from "next";
import { CampaignEdit } from "@/components/dashboard/campaigns/campaign-edit";

export const metadata: Metadata = { title: "Edit campaign" };

export default function EditCampaignPage() {
  return (
    // The wizard reads params and search params on the client.
    <Suspense>
      <CampaignEdit />
    </Suspense>
  );
}
