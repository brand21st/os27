import { Suspense } from "react";
import type { Metadata } from "next";
import { FestivalReportsPage } from "@/components/dashboard/festival/reports";

export const metadata: Metadata = { title: "Festival reports" };

export default function Page() {
  return (
    // Reads the pathname and, in demo mode, the demo clock on the client.
    <Suspense>
      <FestivalReportsPage />
    </Suspense>
  );
}
