import { Suspense } from "react";
import type { Metadata } from "next";
import { PackagesPage } from "@/components/dashboard/sponsors/packages-page";

export const metadata: Metadata = { title: "Sponsorship packages" };

export default function Page() {
  return (
    // Reads route params and the workspace (demo mode and organisation) on the client.
    <Suspense>
      <PackagesPage />
    </Suspense>
  );
}
