import { Suspense } from "react";
import type { Metadata } from "next";
import { HuntDetail } from "@/components/dashboard/hunts/hunt-detail";

export const metadata: Metadata = { title: "Treasure hunt" };

export default function HuntPage() {
  return (
    // HuntDetail reads the id with useParams on the client.
    <Suspense>
      <HuntDetail />
    </Suspense>
  );
}
