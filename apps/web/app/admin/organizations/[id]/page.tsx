import { Suspense } from "react";
import type { Metadata } from "next";
import { OrganizationDetail } from "@/components/admin/organization-detail";

export const metadata: Metadata = { title: "Organisation" };

export default function Page() {
  return (
    // Reads demo mode on the client.
    <Suspense>
      <OrganizationDetail />
    </Suspense>
  );
}
