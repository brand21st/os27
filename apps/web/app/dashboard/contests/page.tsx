import { Suspense } from "react";
import type { Metadata } from "next";
import { ContestsPage } from "@/components/dashboard/contests/contests-page";

export const metadata: Metadata = { title: "Contests" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <ContestsPage />
    </Suspense>
  );
}
