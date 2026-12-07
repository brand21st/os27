import { Suspense } from "react";
import type { Metadata } from "next";
import { QrPage } from "@/components/dashboard/qr/qr-page";

export const metadata: Metadata = { title: "Smart QR Codes" };

export default function SmartQr() {
  return (
    // QrPage reads ?location= with useSearchParams.
    <Suspense>
      <QrPage />
    </Suspense>
  );
}
