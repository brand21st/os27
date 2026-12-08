import { Suspense } from "react";
import type { Metadata } from "next";
import { SponsorDetail } from "@/components/dashboard/sponsors/sponsor-detail";

export const metadata: Metadata = { title: "Sponsor" };

export default function Page() {
  return (
    // Reads route params and the workspace (demo mode and organisation) on the client.
    <Suspense>
      <SponsorDetail />
    </Suspense>
  );
}
