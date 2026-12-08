import { Suspense } from "react";
import type { Metadata } from "next";
import { PlayMapPage } from "@/components/play/map-page";

export const metadata: Metadata = { title: "Map" };

export default function Page() {
  return (
    <Suspense>
      <PlayMapPage />
    </Suspense>
  );
}
