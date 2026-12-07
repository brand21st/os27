import { Suspense } from "react";
import type { Metadata } from "next";
import { CustomersPage } from "@/components/dashboard/customers/customers-page";

export const metadata: Metadata = { title: "Customers" };

export default function Customers() {
  return (
    // Relative times read the clock on the client, which can't be prerendered.
    <Suspense>
      <CustomersPage />
    </Suspense>
  );
}
