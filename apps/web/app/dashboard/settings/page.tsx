import { Suspense } from "react";
import type { Metadata } from "next";
import { SettingsPage } from "@/components/dashboard/settings/settings-page";

export const metadata: Metadata = { title: "Settings" };

export default function Settings() {
  return (
    // The selected tab is read from the URL on the client.
    <Suspense>
      <SettingsPage />
    </Suspense>
  );
}
