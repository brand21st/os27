import { Suspense } from "react";
import type { Metadata } from "next";
import { BusinessProfile } from "@/components/dashboard/network/business-profile";

export const metadata: Metadata = { title: "Business" };

export default function BusinessPage() {
  return (
    // BusinessProfile reads the id with useParams on the client.
    <Suspense>
      <BusinessProfile />
    </Suspense>
  );
}
