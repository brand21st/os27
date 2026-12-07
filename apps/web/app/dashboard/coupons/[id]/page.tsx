import { Suspense } from "react";
import type { Metadata } from "next";
import { CouponDetail } from "@/components/dashboard/coupons/coupon-detail";

export const metadata: Metadata = { title: "Coupon" };

export default function CouponPage() {
  return (
    // CouponDetail reads the id with useParams on the client.
    <Suspense>
      <CouponDetail />
    </Suspense>
  );
}
