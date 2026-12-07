import { Suspense } from "react";
import type { Metadata } from "next";
import { VerifyVisit } from "@/components/fest/verify-visit";

export const metadata: Metadata = { title: "Collect a stamp" };

export default function Page() {
  return (
    <Suspense>
      <VerifyVisit />
    </Suspense>
  );
}
