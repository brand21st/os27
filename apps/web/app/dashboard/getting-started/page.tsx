import { Suspense } from "react";
import type { Metadata } from "next";
import { GettingStartedPage } from "@/components/dashboard/getting-started/getting-started-page";

export const metadata: Metadata = { title: "Getting started" };

export default function Page() {
  return (
    // Reads the workspace on the client.
    <Suspense>
      <GettingStartedPage />
    </Suspense>
  );
}
