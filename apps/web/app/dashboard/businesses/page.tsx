import type { Metadata } from "next";
import { BusinessesPage } from "@/components/dashboard/network/businesses-page";

export const metadata: Metadata = { title: "Businesses" };

export default function Businesses() {
  return <BusinessesPage />;
}
