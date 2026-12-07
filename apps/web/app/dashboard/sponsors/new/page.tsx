import { Suspense } from "react";
import type { Metadata } from "next";
import { SponsorForm } from "@/components/dashboard/sponsors/sponsor-form";

export const metadata: Metadata = { title: "Add sponsor" };

export default function Page() {
  return (
    // Reads route params and the workspace (demo mode and organisation) on the client.
    <Suspense>
      <SponsorForm />
    </Suspense>
  );
}
