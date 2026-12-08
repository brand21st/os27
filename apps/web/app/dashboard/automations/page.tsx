import { Suspense } from "react";
import type { Metadata } from "next";
import { AutomationsPage } from "@/components/dashboard/automations/automations-page";

export const metadata: Metadata = { title: "Automations" };

export default function Page() {
  return (
    // Reads the workspace (demo mode and organisation) on the client.
    <Suspense>
      <AutomationsPage />
    </Suspense>
  );
}
