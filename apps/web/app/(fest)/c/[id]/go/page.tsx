import { Suspense } from "react";
import type { Metadata } from "next";
import { TrackedLink } from "@/components/fest/tracked-link";

export const metadata: Metadata = { title: "Opening" };

export default function Page() {
  return (
    <Suspense>
      <TrackedLink />
    </Suspense>
  );
}
