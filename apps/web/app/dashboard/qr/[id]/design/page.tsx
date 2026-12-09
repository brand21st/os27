import { Suspense } from "react";
import type { Metadata } from "next";
import { QrStudio } from "@/components/dashboard/qr/studio/qr-studio";

export const metadata: Metadata = { title: "QR studio" };

export default function QrStudioPage() {
  return (
    // QrStudio reads the id with useParams on the client.
    <Suspense>
      <QrStudio />
    </Suspense>
  );
}
