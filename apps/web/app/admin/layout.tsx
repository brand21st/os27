import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { DashboardProviders } from "@/components/dashboard/providers";
import { THEME_BOOT_SCRIPT } from "@/lib/dashboard/theme-script";

export const metadata: Metadata = {
  title: { default: "Platform admin", template: "%s · Platform admin · Engage OS" },
  robots: { index: false, follow: false },
};

/*
 * Platform Super Admin (spec §19). Separate from /dashboard because platform admins are not
 * members of an organisation: the API checks the `platform_admins` table on every /admin
 * request and refuses everyone else, whatever this layout renders.
 */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      <DashboardProviders>
        <AdminShell>{children}</AdminShell>
      </DashboardProviders>
    </>
  );
}
