"use client";

import { useParams } from "next/navigation";
import { FestLinkButton, FestNotice, FestShell } from "./shell";

/** `/qr/unavailable`: a short link that is paused, expired or unknown. */
export function QrUnavailable() {
  return (
    <FestShell>
      <FestNotice title="This code isn't active">
        The QR code you scanned has been paused or has ended. Ask at the stall or the info desk for
        a current one.
      </FestNotice>
    </FestShell>
  );
}

/** Short-link destinations that have no visitor screen yet. */
export function NotHereYet({ kind }: { kind: "business" | "check-in" | "coupon" }) {
  const params = useParams<{ id: string }>();
  const copy = {
    business: {
      title: "Stall page coming soon",
      body: "Stall profiles aren't published yet. Look for the passport code at the counter.",
    },
    "check-in": {
      title: "Check-in isn't open here",
      body: "This location doesn't take check-ins yet. Scan the stall's passport code instead.",
    },
    coupon: {
      title: "Coupons open soon",
      body: "Coupon codes can't be claimed from a QR code yet. Open the passport to see rewards.",
    },
  }[kind];
  return (
    <FestShell>
      <FestNotice
        title={copy.title}
        action={
          kind === "coupon" && params.id ? (
            <FestLinkButton href={`/c/${params.id}`}>Open the passport</FestLinkButton>
          ) : undefined
        }
      >
        {copy.body}
      </FestNotice>
    </FestShell>
  );
}
