import { Suspense } from "react";
import type { Metadata } from "next";
import { WebhookDetail } from "@/components/dashboard/integrations/webhook-detail";

export const metadata: Metadata = { title: "Webhook endpoint" };

export default function WebhookPage() {
  return (
    // WebhookDetail reads the id with useParams on the client.
    <Suspense>
      <WebhookDetail />
    </Suspense>
  );
}
