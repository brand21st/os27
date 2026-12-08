import { Suspense } from "react";
import type { Metadata } from "next";
import { UsagePage } from "@/components/admin/usage-page";

export const metadata: Metadata = { title: "Platform usage" };

export default function Page() {
  return (
    // Reads demo mode on the client.
    <Suspense>
      <UsagePage />
    </Suspense>
  );
}
