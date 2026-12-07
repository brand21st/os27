import type { Metadata } from "next";
import { CouponsPage } from "@/components/dashboard/coupons/coupons-page";

export const metadata: Metadata = { title: "Coupons" };

export default function Coupons() {
  return <CouponsPage />;
}
