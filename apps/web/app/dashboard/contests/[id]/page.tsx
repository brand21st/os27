import { Suspense } from "react";
import type { Metadata } from "next";
import { ContestDetail } from "@/components/dashboard/contests/contest-detail";

export const metadata: Metadata = { title: "Contest" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <ContestDetail />
    </Suspense>
  );
}
