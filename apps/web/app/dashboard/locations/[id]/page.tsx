import { Suspense } from "react";
import type { Metadata } from "next";
import { LocationDetail } from "@/components/dashboard/network/location-detail";

export const metadata: Metadata = { title: "Location" };

export default function LocationPage() {
  return (
    // LocationDetail reads the id with useParams on the client.
    <Suspense>
      <LocationDetail />
    </Suspense>
  );
}
