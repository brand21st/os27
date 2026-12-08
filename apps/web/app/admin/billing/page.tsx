import { Suspense } from "react";
import type { Metadata } from "next";
import { BillingPage } from "@/components/admin/billing-page";

export const metadata: Metadata = { title: "Billing" };

export default function Page() {
  return (
    // Reads demo mode on the client.
    <Suspense>
      <BillingPage />
    </Suspense>
  );
}
