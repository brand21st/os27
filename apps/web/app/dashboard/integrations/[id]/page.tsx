import { Suspense } from "react";
import type { Metadata } from "next";
import { IntegrationDetail } from "@/components/dashboard/integrations/integration-detail";

export const metadata: Metadata = { title: "Integration" };

export default function IntegrationPage() {
  return (
    // IntegrationDetail reads the id with useParams on the client.
    <Suspense>
      <IntegrationDetail />
    </Suspense>
  );
}
