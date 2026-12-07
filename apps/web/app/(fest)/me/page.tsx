import { Suspense } from "react";
import type { Metadata } from "next";
import { MyRewards } from "@/components/fest/my-rewards";

export const metadata: Metadata = { title: "My rewards" };

export default function Page() {
  return (
    <Suspense>
      <MyRewards />
    </Suspense>
  );
}
