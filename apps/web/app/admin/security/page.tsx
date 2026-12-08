import { Suspense } from "react";
import type { Metadata } from "next";
import { SecurityPage } from "@/components/admin/security-page";

export const metadata: Metadata = { title: "Security log" };

export default function Page() {
  return (
    // Reads demo mode on the client.
    <Suspense>
      <SecurityPage />
    </Suspense>
  );
}
