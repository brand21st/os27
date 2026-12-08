"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FestShell } from "./shell";
import { QrImage } from "./qr-image";

const noop = () => () => {};

/**
 * `/r/:token`: the visitor's reward pass. Staff scan this QR (or type the staff code shown in
 * My rewards) on their redeem screen. It works once.
 */
export function RedeemQr() {
  const { token } = useParams<{ token: string }>();
  // The pass encodes this page's own address; the origin is only known in the browser.
  const origin = useSyncExternalStore(
    noop,
    () => window.location.origin,
    () => null,
  );
  const url = origin ? `${origin}/r/${encodeURIComponent(token)}` : null;

  return (
    <FestShell title="Reward pass">
      <div className="pt-2 text-center">
        <h1 className="font-display text-[1.75rem] leading-tight font-extrabold text-forest">
          Show this to the stall
        </h1>
        <p className="mt-1.5 text-sm text-forest-ink/70">
          Staff scan it once to hand over your reward. Turn your screen brightness up.
        </p>
        <div className="mx-auto mt-6 w-full max-w-[18rem] rounded-2xl bg-white p-3 shadow-[0_1px_0_var(--color-lichen)]">
          {url ? (
            <QrImage value={url} label="Reward pass QR code" className="block w-full" />
          ) : (
            <div className="aspect-square" />
          )}
        </div>
        <p className="mt-4 text-xs break-all text-forest-ink/40">Pass {token.slice(0, 8)}…</p>
        <p className="mt-6 text-sm text-forest-ink/70">
          Can&apos;t scan? Read out the staff code from{" "}
          <Link href="/me" className="font-semibold text-moss hover:underline">
            My rewards
          </Link>
          .
        </p>
      </div>
    </FestShell>
  );
}
