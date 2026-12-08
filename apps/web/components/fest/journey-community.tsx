"use client";

import type { PublicContest, PublicOtp, PublicReferral } from "@engage/flows";
import { CircleCheck, Copy, Share2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/lib/dashboard/api";
import { useEnterContest, useReferralLink, useSendOtp, useVerifyOtp } from "@/lib/fest/queries";
import { festError } from "./errors";
import { FestButton } from "./shell";

// Phase 13: WhatsApp number checks, contest entries and invite links on the journey card.
// Codes are made, sent and checked on the server; this only collects what the visitor types.

const fieldClass =
  "w-full rounded-xl border border-lichen bg-white px-3.5 py-2.5 text-[15px] text-forest outline-none focus-visible:border-moss focus-visible:ring-3 focus-visible:ring-turmeric/50 aria-invalid:border-red-600";

function Note({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="mt-3 flex items-start gap-2 rounded-xl bg-lichen/50 px-4 py-3 text-sm text-forest"
      role="status"
    >
      <CircleCheck className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

const OTP_COPY: Record<string, string> = {
  OTP_PHONE_INVALID: "That doesn't look like a WhatsApp number. Include the country code.",
  OTP_NOT_AVAILABLE: "WhatsApp codes aren't available right now. Try again later.",
  OTP_TOO_MANY: "You've asked for the most codes this step allows.",
};

function otpError(e: unknown): string {
  if (e instanceof ApiError && e.code && OTP_COPY[e.code]) return OTP_COPY[e.code]!;
  return festError(e);
}

export function JourneyOtp({ campaignId, otp }: { campaignId: string; otp: PublicOtp }) {
  const send = useSendOtp(campaignId);
  const verify = useVerifyOtp(campaignId);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<{ sendsLeft: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const done = verify.data?.status === "verified" || verify.data?.status === "failed";

  const onSend = () => {
    setProblem(null);
    send.mutate(
      { nodeId: otp.nodeId, phone },
      {
        onSuccess: (r) => {
          setSent({ sendsLeft: r.sendsLeft });
          setCode("");
        },
        onError: (e) => setProblem(otpError(e)),
      },
    );
  };
  const onVerify = () => {
    setProblem(null);
    verify.mutate(
      { nodeId: otp.nodeId, code },
      {
        onSuccess: (r) => {
          if (r.status === "wrong") {
            setProblem(
              `That code isn't right. ${r.attemptsLeft} ${r.attemptsLeft === 1 ? "try" : "tries"} left.`,
            );
          } else if (r.status === "expired" || r.status === "no_code") {
            setProblem("That code has expired. Ask for a new one.");
            setSent(null);
          }
        },
        onError: (e) => setProblem(otpError(e)),
      },
    );
  };

  if (done) {
    return verify.data?.status === "verified" ? (
      <Note>Your WhatsApp number is verified. Your next step will appear here in a moment.</Note>
    ) : (
      <Note>That was the last try for this code. Your next step will appear here in a moment.</Note>
    );
  }

  return (
    <div className="mt-3 space-y-3">
      {otp.intro ? <p className="text-sm text-forest-ink/80">{otp.intro}</p> : null}
      {!sent ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            onSend();
          }}
        >
          <label
            htmlFor={`otp-phone-${otp.nodeId}`}
            className="block text-sm font-semibold text-forest"
          >
            WhatsApp number
          </label>
          <input
            id={`otp-phone-${otp.nodeId}`}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="+91 98765 43210"
            maxLength={24}
            className={fieldClass}
            value={phone}
            aria-invalid={!!problem || undefined}
            onChange={(e) => setPhone(e.target.value)}
          />
          <FestButton type="submit" disabled={send.isPending || phone.trim().length < 6}>
            {send.isPending ? "Sending…" : "Send me a code"}
          </FestButton>
        </form>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            onVerify();
          }}
        >
          <label
            htmlFor={`otp-code-${otp.nodeId}`}
            className="block text-sm font-semibold text-forest"
          >
            Code from WhatsApp
          </label>
          <p className="text-xs text-forest-ink/60">
            We sent a 6-digit code to {phone}. It works for {otp.expiryMinutes} minutes.
          </p>
          <input
            id={`otp-code-${otp.nodeId}`}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            className={`${fieldClass} tracking-[0.4em] tabular-nums`}
            value={code}
            aria-invalid={!!problem || undefined}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
          <div className="flex flex-wrap items-center gap-2">
            <FestButton type="submit" disabled={verify.isPending || code.length !== 6}>
              {verify.isPending ? "Checking…" : "Verify"}
            </FestButton>
            {sent.sendsLeft > 0 ? (
              <FestButton variant="quiet" disabled={send.isPending} onClick={onSend}>
                Send a new code
              </FestButton>
            ) : null}
            <FestButton
              variant="quiet"
              onClick={() => {
                setSent(null);
                setProblem(null);
              }}
            >
              Change number
            </FestButton>
          </div>
        </form>
      )}
      {problem ? (
        <p className="text-sm text-red-700" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

export function JourneyContest({
  campaignId,
  contest,
}: {
  campaignId: string;
  contest: PublicContest;
}) {
  const enter = useEnterContest(campaignId);
  const [text, setText] = useState("");
  const id = `contest-${contest.nodeId}`;

  if (contest.entered || enter.isSuccess) {
    return (
      <Note>
        Your entry is in. The organisers will announce the results here once entries close.
      </Note>
    );
  }
  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        enter.mutate(
          { nodeId: contest.nodeId, text: text.trim() },
          { onError: (err) => toast.error(festError(err)) },
        );
      }}
    >
      <label htmlFor={id} className="block text-sm font-semibold text-forest">
        {contest.prompt}
      </label>
      <textarea
        id={id}
        rows={4}
        maxLength={contest.maxLength}
        className={fieldClass}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <p className="text-right text-xs text-forest-ink/60 tabular-nums">
        {text.length} / {contest.maxLength}
      </p>
      <p className="text-xs text-forest-ink/60">
        You can enter once. Entries can&apos;t be changed.
      </p>
      <FestButton type="submit" disabled={enter.isPending || !text.trim()}>
        {enter.isPending ? "Sending…" : "Send my entry"}
      </FestButton>
    </form>
  );
}

export function JourneyReferral({
  campaignId,
  referral,
}: {
  campaignId: string;
  referral: PublicReferral;
}) {
  const link = useReferralLink(campaignId, referral.nodeId);
  if (link.isPending) {
    return <p className="mt-3 text-sm text-forest-ink/60">Making your invite link…</p>;
  }
  if (link.error) {
    return (
      <p className="mt-3 text-sm text-red-700" role="alert">
        {festError(link.error)}
      </p>
    );
  }
  const url = `${window.location.origin}/c/${campaignId}?ref=${link.data.code}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Invite link copied");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it instead.");
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: referral.title, url });
    } catch {
      // Closed the share sheet.
    }
  };
  return (
    <div className="mt-3 space-y-2">
      <label htmlFor={`ref-${referral.nodeId}`} className="block text-sm font-semibold text-forest">
        Your invite link
      </label>
      <input
        id={`ref-${referral.nodeId}`}
        readOnly
        className={`${fieldClass} text-sm`}
        value={url}
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="flex flex-wrap gap-2">
        <FestButton onClick={copy}>
          <Copy className="size-4" aria-hidden />
          Copy link
        </FestButton>
        {typeof navigator !== "undefined" && "share" in navigator ? (
          <FestButton variant="quiet" onClick={share}>
            <Share2 className="size-4" aria-hidden />
            Share
          </FestButton>
        ) : null}
      </div>
      <p className="text-xs text-forest-ink/60">Friends count once they join with your link.</p>
    </div>
  );
}
