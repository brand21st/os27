import { Suspense } from "react";
import type { Metadata } from "next";
import { AuditLogPage } from "@/components/dashboard/settings/audit-log-page";

export const metadata: Metadata = { title: "Audit log" };

export default function AuditLog() {
  return (
    // Relative times read the clock on the client, which can't be prerendered.
    <Suspense>
      <AuditLogPage />
    </Suspense>
  );
}
