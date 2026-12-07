import { Suspense } from "react";
import type { Metadata } from "next";
import { QrDetail } from "@/components/dashboard/qr/qr-detail";

export const metadata: Metadata = { title: "QR code" };

export default function QrCodePage() {
  return (
    // QrDetail reads the id with useParams on the client.
    <Suspense>
      <QrDetail />
    </Suspense>
  );
}
