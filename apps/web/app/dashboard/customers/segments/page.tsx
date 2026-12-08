import { Suspense } from "react";
import type { Metadata } from "next";
import { SegmentsPage } from "@/components/dashboard/customers/segments-page";

export const metadata: Metadata = { title: "Segments" };

export default function Segments() {
  return (
    <Suspense>
      <SegmentsPage />
    </Suspense>
  );
}
