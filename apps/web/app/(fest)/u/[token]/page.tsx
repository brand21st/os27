import { Suspense } from "react";
import type { Metadata } from "next";
import { Unsubscribe } from "@/components/fest/unsubscribe";

export const metadata: Metadata = { title: "Unsubscribe" };

export default function Page() {
  return (
    <Suspense>
      <Unsubscribe />
    </Suspense>
  );
}
