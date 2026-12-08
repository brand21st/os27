import { Suspense } from "react";
import type { Metadata } from "next";
import { ApiPage } from "@/components/admin/api-page";

export const metadata: Metadata = { title: "API monitoring" };

export default function Page() {
  return (
    // Reads demo mode on the client.
    <Suspense>
      <ApiPage />
    </Suspense>
  );
}
