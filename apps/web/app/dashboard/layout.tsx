import type { Metadata } from "next";
import { AppShell } from "@/components/dashboard/app-shell";
import { DashboardProviders } from "@/components/dashboard/providers";
import { THEME_BOOT_SCRIPT } from "@/lib/dashboard/theme-script";

export const metadata: Metadata = {
  title: { default: "Dashboard", template: "%s · Engage OS" },
  robots: { index: false, follow: false },
};

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <>
      {/* Applies the saved light/dark preference before first paint to avoid a flash. */}
      <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      <DashboardProviders>
        <AppShell>{children}</AppShell>
      </DashboardProviders>
    </>
  );
}
