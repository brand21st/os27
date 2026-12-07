import { Suspense } from "react";
import type { Metadata } from "next";
import { CustomerDetail } from "@/components/dashboard/customers/customer-detail";

export const metadata: Metadata = { title: "Customer" };

export default function CustomerPage() {
  return (
    // CustomerDetail reads the id with useParams on the client.
    <Suspense>
      <CustomerDetail />
    </Suspense>
  );
}
