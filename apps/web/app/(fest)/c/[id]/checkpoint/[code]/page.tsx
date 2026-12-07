import { Suspense } from "react";
import type { Metadata } from "next";
import { CheckpointClaim } from "@/components/fest/checkpoint-claim";

export const metadata: Metadata = { title: "Collect a stamp" };

export default function Page() {
  return (
    <Suspense>
      <CheckpointClaim />
    </Suspense>
  );
}
