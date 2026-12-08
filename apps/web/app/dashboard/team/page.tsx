import { Suspense } from "react";
import type { Metadata } from "next";
import { TeamPage } from "@/components/dashboard/team/team-page";

export const metadata: Metadata = { title: "Team" };

export default function Team() {
  return (
    // Relative times read the clock on the client, which can't be prerendered.
    <Suspense>
      <TeamPage />
    </Suspense>
  );
}
