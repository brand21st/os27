import type { Metadata } from "next";
import { OverviewPage } from "@/components/dashboard/overview/overview-page";

export const metadata: Metadata = { title: "Overview" };

export default function DashboardOverview() {
  return <OverviewPage />;
}
