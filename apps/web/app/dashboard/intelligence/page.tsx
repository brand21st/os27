import { Suspense } from "react";
import type { Metadata } from "next";
import { IntelligencePage } from "@/components/dashboard/intelligence/intelligence-page";

export const metadata: Metadata = { title: "AI Intelligence" };

export default function Page() {
  return (
    // Reads the view from the URL and the workspace (demo mode and organisation) on the client.
    <Suspense>
      <IntelligencePage />
    </Suspense>
  );
}
