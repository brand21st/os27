import { Suspense } from "react";
import type { Metadata } from "next";
import { MemberDetail } from "@/components/dashboard/team/member-detail";

export const metadata: Metadata = { title: "Team member" };

export default function MemberPage() {
  return (
    // MemberDetail reads the id with useParams on the client.
    <Suspense>
      <MemberDetail />
    </Suspense>
  );
}
