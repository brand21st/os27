import { Suspense } from "react";
import type { Metadata } from "next";
import { HuntBuilder } from "@/components/dashboard/hunts/hunt-builder";

export const metadata: Metadata = { title: "Create treasure hunt" };

export default function NewHunt() {
  return (
    // HuntBuilder reads route params on the client.
    <Suspense>
      <HuntBuilder />
    </Suspense>
  );
}
