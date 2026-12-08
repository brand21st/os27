"use client";

import { useParams } from "next/navigation";
import { useUnsubscribe } from "@/lib/fest/queries";
import { festError } from "./errors";
import { FestButton, FestNotice, FestShell } from "./shell";

const CHANNEL = {
  email: "emails",
  sms: "text messages",
  whatsapp: "WhatsApp messages",
  push: "notifications",
} as const;

/**
 * `/u/[token]`: opt out of a channel from a message link. It asks first, so link scanners that
 * open the URL don't unsubscribe anyone.
 */
export function Unsubscribe() {
  const { token } = useParams<{ token: string }>();
  const unsubscribe = useUnsubscribe();
  const valid = /^[0-9a-f]{64}$/.test(token ?? "");

  if (!valid) {
    return (
      <FestShell title="Unsubscribe">
        <FestNotice title="This link isn’t complete">
          Open the unsubscribe link from your message again, or copy the whole link.
        </FestNotice>
      </FestShell>
    );
  }

  if (unsubscribe.isSuccess) {
    const r = unsubscribe.data;
    return (
      <FestShell title="Unsubscribe">
        <FestNotice
          title={r.alreadyOptedOut ? "You’re already unsubscribed" : "You’re unsubscribed"}
        >
          {r.organization} won’t send you marketing {CHANNEL[r.channel]} any more. Your passport,
          points and rewards are not affected.
        </FestNotice>
      </FestShell>
    );
  }

  return (
    <FestShell title="Unsubscribe">
      <FestNotice
        title="Stop these messages?"
        action={
          <FestButton disabled={unsubscribe.isPending} onClick={() => unsubscribe.mutate(token)}>
            {unsubscribe.isPending ? "Unsubscribing…" : "Unsubscribe"}
          </FestButton>
        }
      >
        You’ll stop getting marketing messages on the channel this link came from. Your passport,
        points and rewards stay as they are.
        {unsubscribe.isError && (
          <p role="alert" className="mt-3 font-medium text-destructive">
            {festError(unsubscribe.error)}
          </p>
        )}
      </FestNotice>
    </FestShell>
  );
}
