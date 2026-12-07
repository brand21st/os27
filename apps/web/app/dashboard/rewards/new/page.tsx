import { Suspense } from "react";
import type { Metadata } from "next";
import { RewardBuilder } from "@/components/dashboard/rewards/reward-form";

export const metadata: Metadata = { title: "Create reward" };

export default function NewReward() {
  return (
    <Suspense>
      <RewardBuilder />
    </Suspense>
  );
}
