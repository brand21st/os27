import { Suspense } from "react";
import type { Metadata } from "next";
import { AnalyticsPage } from "@/components/dashboard/analytics/analytics-page";

export const metadata: Metadata = { title: "Analytics" };

export default function Page() {
  return (
    // Reads the section from the URL and the workspace (demo mode and organisation) on the client.
    <Suspense>
      <AnalyticsPage />
    </Suspense>
  );
}
