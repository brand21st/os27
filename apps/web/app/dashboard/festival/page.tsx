import { Suspense } from "react";
import type { Metadata } from "next";
import { FestivalOverviewPage } from "@/components/dashboard/festival/overview";

export const metadata: Metadata = { title: "Festival workspace" };

export default function Page() {
  return (
    // Reads the pathname and, in demo mode, the demo clock on the client.
    <Suspense>
      <FestivalOverviewPage />
    </Suspense>
  );
}
