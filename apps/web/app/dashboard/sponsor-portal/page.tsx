import { Suspense } from "react";
import type { Metadata } from "next";
import { SponsorPortalPage } from "@/components/dashboard/sponsor-portal/sponsor-portal-page";

export const metadata: Metadata = { title: "Sponsor portal" };

export default function Page() {
  return (
    // Reads the workspace (demo mode, organisation and role) on the client.
    <Suspense>
      <SponsorPortalPage />
    </Suspense>
  );
}
