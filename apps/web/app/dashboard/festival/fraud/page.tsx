import { Suspense } from "react";
import type { Metadata } from "next";
import { FestivalFraudPage } from "@/components/dashboard/festival/fraud";

export const metadata: Metadata = { title: "Fraud monitoring" };

export default function Page() {
  return (
    // Reads the pathname and, in demo mode, the demo clock on the client.
    <Suspense>
      <FestivalFraudPage />
    </Suspense>
  );
}
