import { Suspense } from "react";
import type { Metadata } from "next";
import { PlayRewardsPage } from "@/components/play/rewards-page";

export const metadata: Metadata = { title: "Reward" };

export default function Page() {
  return (
    <Suspense>
      <PlayRewardsPage />
    </Suspense>
  );
}
