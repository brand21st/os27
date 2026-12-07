import { Suspense } from "react";
import type { Metadata } from "next";
import { RedeemQr } from "@/components/fest/redeem-qr";

export const metadata: Metadata = { title: "Reward pass" };

export default function Page() {
  return (
    <Suspense>
      <RedeemQr />
    </Suspense>
  );
}
