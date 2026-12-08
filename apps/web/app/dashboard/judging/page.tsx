import { Suspense } from "react";
import type { Metadata } from "next";
import { JudgingPage } from "@/components/dashboard/judging/judging-page";

export const metadata: Metadata = { title: "Judging" };

export default function Page() {
  return (
    // Reads the workspace (demo mode, organisation and role) on the client.
    <Suspense>
      <JudgingPage />
    </Suspense>
  );
}
