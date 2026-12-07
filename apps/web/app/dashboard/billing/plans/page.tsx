import type { Metadata } from "next";
import { PlansPage } from "@/components/dashboard/billing/plans-page";

export const metadata: Metadata = { title: "Plans" };

export default function Plans() {
  return <PlansPage />;
}
