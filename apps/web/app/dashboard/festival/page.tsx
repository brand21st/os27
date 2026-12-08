import { Suspense } from "react";
import type { Metadata } from "next";
import { FestivalHome } from "@/components/dashboard/festival/festival-home";

export const metadata: Metadata = { title: "Festival workspace" };

export default function FestivalPage() {
  return (
    // Reads the pathname and, in demo mode, the demo clock on the client.
    <Suspense>
      <FestivalHome />
    </Suspense>
  );
}
