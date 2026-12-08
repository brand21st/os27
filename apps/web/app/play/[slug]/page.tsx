import { Suspense } from "react";
import type { Metadata } from "next";
import { PlayHomePage } from "@/components/play/home-page";

// Same segment as the play layout, so its title template does not apply here.
export const metadata: Metadata = { title: { absolute: "Home · Play" } };

export default function Page() {
  return (
    <Suspense>
      <PlayHomePage />
    </Suspense>
  );
}
