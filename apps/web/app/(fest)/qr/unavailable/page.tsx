import { Suspense } from "react";
import type { Metadata } from "next";
import { QrUnavailable } from "@/components/fest/info-pages";

export const metadata: Metadata = { title: "Code not active" };

export default function Page() {
  return (
    <Suspense>
      <QrUnavailable />
    </Suspense>
  );
}
