import { Suspense } from "react";
import type { Metadata } from "next";
import { ApiPage } from "@/components/dashboard/integrations/api-page";

export const metadata: Metadata = { title: "API & Webhooks" };

export default function Api() {
  return (
    // The selected tab is read from the URL on the client.
    <Suspense>
      <ApiPage />
    </Suspense>
  );
}
