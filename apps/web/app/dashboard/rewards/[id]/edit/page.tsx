import { Suspense } from "react";
import type { Metadata } from "next";
import { RewardBuilder } from "@/components/dashboard/rewards/reward-form";

export const metadata: Metadata = { title: "Edit reward" };

export default function EditReward() {
  return (
    <Suspense>
      <RewardBuilder />
    </Suspense>
  );
}
