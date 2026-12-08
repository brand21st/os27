import { Suspense } from "react";
import type { Metadata } from "next";
import { FestivalMapPage } from "@/components/dashboard/festival/map";

export const metadata: Metadata = { title: "Town map" };

export default function Page() {
  return (
    // Reads the pathname and, in demo mode, the demo clock on the client.
    <Suspense>
      <FestivalMapPage />
    </Suspense>
  );
}
