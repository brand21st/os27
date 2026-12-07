import type { Metadata } from "next";
import { CampaignsPage } from "@/components/dashboard/campaigns/campaigns-page";

export const metadata: Metadata = { title: "Campaigns" };

export default function Campaigns() {
  return <CampaignsPage />;
}
