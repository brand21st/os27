import type { Metadata } from "next";
import { TemplatesPage } from "@/components/dashboard/campaigns/templates-page";

export const metadata: Metadata = { title: "Campaign templates" };

export default function CampaignTemplates() {
  return <TemplatesPage />;
}
