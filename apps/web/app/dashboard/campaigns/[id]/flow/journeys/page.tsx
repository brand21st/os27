import { Suspense } from "react";
import type { Metadata } from "next";
import { JourneysPage } from "@/components/dashboard/flows/journeys-page";

export const metadata: Metadata = { title: "Journeys" };

export default function CampaignJourneysPage() {
  return (
    // The page reads the campaign id on the client.
    <Suspense>
      <JourneysPage />
    </Suspense>
  );
}
