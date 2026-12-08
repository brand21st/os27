import { Suspense } from "react";
import type { Metadata } from "next";
import { ContestBuilder } from "@/components/dashboard/contests/contest-builder";

export const metadata: Metadata = { title: "Create contest" };

export default function Page() {
  return (
    // Reads route params and, in demo mode, the demo clock on the client.
    <Suspense>
      <ContestBuilder />
    </Suspense>
  );
}
