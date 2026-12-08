import { Suspense, type ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { PlayProviders, PlayShell, PlayShellFallback } from "@/components/play/shell";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: { default: "Play", template: "%s · Play" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

/*
 * Customer player app (spec: /play/[campaign-slug]). Public and mobile-first, outside the
 * dashboard: no workspace, no staff session. Slugs starting "demo-" run on demo data; every
 * other slug calls the public API, which decides every verification and claim itself.
 */
export default function PlayLayout({ children }: { children: ReactNode }) {
  return (
    <PlayProviders>
      <Suspense
        fallback={
          <PlayShellFallback>
            <Skeleton className="h-40" />
          </PlayShellFallback>
        }
      >
        <PlayShell>{children}</PlayShell>
      </Suspense>
    </PlayProviders>
  );
}
