import { Suspense } from "react";
import type { Metadata } from "next";
import { FestivalGiftsPage } from "@/components/dashboard/festival/gifts";

export const metadata: Metadata = { title: "Gift desk" };

export default function Page() {
  return (
    // Reads the pathname and, in demo mode, the demo clock on the client.
    <Suspense>
      <FestivalGiftsPage />
    </Suspense>
  );
}
