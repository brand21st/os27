import { Suspense } from "react";
import type { Metadata } from "next";
import { SystemHealthPage } from "@/components/admin/system-health-page";

export const metadata: Metadata = { title: "System health" };

export default function Page() {
  return (
    // Reads demo mode on the client.
    <Suspense>
      <SystemHealthPage />
    </Suspense>
  );
}
