import { Suspense } from "react";
import type { Metadata } from "next";
import { RewardDetail } from "@/components/dashboard/rewards/reward-detail";

export const metadata: Metadata = { title: "Reward" };

export default function RewardPage() {
  return (
    // RewardDetail reads the id with useParams on the client.
    <Suspense>
      <RewardDetail />
    </Suspense>
  );
}
