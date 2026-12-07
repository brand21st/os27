import { Suspense } from "react";
import type { Metadata } from "next";
import { CampaignDetail } from "@/components/dashboard/campaigns/campaign-detail";

export const metadata: Metadata = { title: "Campaign" };

export default function CampaignPage() {
  return (
    // CampaignDetail reads the id with useParams on the client.
    <Suspense>
      <CampaignDetail />
    </Suspense>
  );
}
