import { Suspense } from "react";
import type { Metadata } from "next";
import { HuntBuilder } from "@/components/dashboard/hunts/hunt-builder";

export const metadata: Metadata = { title: "Edit treasure hunt" };

export default function EditHunt() {
  return (
    // HuntBuilder reads the id with useParams on the client.
    <Suspense>
      <HuntBuilder />
    </Suspense>
  );
}
