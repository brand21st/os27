import { Suspense } from "react";
import type { Metadata } from "next";
import { StaffConsole } from "@/components/fest/staff-console";

export const metadata: Metadata = { title: "Stall screen" };

export default function Page() {
  return (
    <Suspense>
      <StaffConsole />
    </Suspense>
  );
}
