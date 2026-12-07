import { Suspense } from "react";
import type { Metadata } from "next";
import { BillingPage } from "@/components/dashboard/billing/billing-page";

export const metadata: Metadata = { title: "Billing" };

export default function Billing() {
  return (
    // Reads the clock on the client for the card expiry check.
    <Suspense>
      <BillingPage />
    </Suspense>
  );
}
