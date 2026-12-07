import { Suspense } from "react";
import type { Metadata } from "next";
import { Passport } from "@/components/fest/passport";

export const metadata: Metadata = { title: "Festival passport" };

export default function Page() {
  return (
    <Suspense>
      <Passport />
    </Suspense>
  );
}
