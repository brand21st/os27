import { Suspense } from "react";
import type { Metadata } from "next";
import { LocationsPage } from "@/components/dashboard/network/locations-page";

export const metadata: Metadata = { title: "Locations" };

export default function Locations() {
  return (
    // LocationsPage reads ?business= with useSearchParams.
    <Suspense>
      <LocationsPage />
    </Suspense>
  );
}
