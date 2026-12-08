import { Suspense } from "react";
import type { Metadata } from "next";
import { SponsorsPage } from "@/components/dashboard/sponsors/sponsors-page";

export const metadata: Metadata = { title: "Sponsors" };

export default function Page() {
  return (
    // Reads route params and the workspace (demo mode and organisation) on the client.
    <Suspense>
      <SponsorsPage />
    </Suspense>
  );
}
