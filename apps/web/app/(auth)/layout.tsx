import type { Metadata } from "next";
import { FestProviders } from "@/components/fest/providers";
import { AuthShell } from "@/components/auth/auth-shell";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Business login and signup. Shares the InsForge session with the dashboard and fest screens. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <FestProviders>
      <AuthShell>{children}</AuthShell>
    </FestProviders>
  );
}
