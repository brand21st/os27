import { Suspense } from "react";
import type { Metadata } from "next";
import { RewardsPage } from "@/components/dashboard/rewards/rewards-page";

export const metadata: Metadata = { title: "Rewards" };

export default function Rewards() {
  return (
    // RewardsPage reads ?view= with useSearchParams.
    <Suspense>
      <RewardsPage />
    </Suspense>
  );
}
