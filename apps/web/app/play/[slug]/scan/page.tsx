import { Suspense } from "react";
import type { Metadata } from "next";
import { PlayScanPage } from "@/components/play/scan-page";

export const metadata: Metadata = { title: "Verify" };

export default function Page() {
  return (
    <Suspense>
      <PlayScanPage />
    </Suspense>
  );
}
