import { Suspense } from "react";
import type { Metadata } from "next";
import { OrganizationsPage } from "@/components/admin/organizations-page";

export const metadata: Metadata = { title: "Organisations" };

export default function Page() {
  return (
    // Reads demo mode on the client.
    <Suspense>
      <OrganizationsPage />
    </Suspense>
  );
}
