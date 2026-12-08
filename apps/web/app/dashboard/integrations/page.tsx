import { Suspense } from "react";
import type { Metadata } from "next";
import { IntegrationsPage } from "@/components/dashboard/integrations/marketplace";

export const metadata: Metadata = { title: "Integrations" };

export default function Integrations() {
  return (
    // Reads the clock on the client for key expiry.
    <Suspense>
      <IntegrationsPage />
    </Suspense>
  );
}
