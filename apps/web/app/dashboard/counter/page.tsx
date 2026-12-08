import { Suspense } from "react";
import type { Metadata } from "next";
import { CounterPage } from "@/components/dashboard/counter/counter-page";

export const metadata: Metadata = { title: "Counter" };

export default function Page() {
  return (
    // Reads the workspace (demo mode, organisation and role) on the client.
    <Suspense>
      <CounterPage />
    </Suspense>
  );
}
