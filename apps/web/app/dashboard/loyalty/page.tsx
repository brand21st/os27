import type { Metadata } from "next";
import { LoyaltyPage } from "@/components/dashboard/loyalty/loyalty-page";

export const metadata: Metadata = { title: "Loyalty" };

export default function Loyalty() {
  return <LoyaltyPage />;
}
