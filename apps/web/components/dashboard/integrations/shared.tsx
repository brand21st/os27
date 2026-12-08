"use client";

import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  UNSENT_WEBHOOK_EVENTS,
  WebhookEvent,
  WebhookInput,
  type ApiKey,
  type ApiScope,
  type DeliveryStatus,
  type WebhookEndpoint,
  type WebhookParsed,
} from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { useWorkspace } from "../workspace-context";

export const SCOPES: Record<ApiScope, { label: string; help: string; sensitive?: boolean }> = {
  "campaigns:read": { label: "Read campaigns", help: "Campaigns, their status and public links." },
  "campaigns:write": {
    label: "Change campaigns",
    help: "Create, change and publish campaigns, checkpoints and leaderboards.",
  },
  "customers:read": {
    label: "Read customers",
    help: "Names, contact details and consent. Only give this to systems you trust with personal data.",
    sensitive: true,
  },
  "qr:read": {
    label: "Read QR codes",
    help: "QR codes and where they point. Scan counts also need Read analytics.",
  },
  "rewards:read": { label: "Read rewards", help: "Rewards, stock and claims." },
  "coupons:redeem": {
    label: "Redeem coupons",
    help: "Check and redeem a coupon code at a till. Each code still works only once.",
  },
  "analytics:read": { label: "Read analytics", help: "Totals and trends, no personal data." },
};

export const EVENTS: Record<WebhookEvent, string> = {
  "campaign.published": "A campaign version goes live",
  "campaign.ended": "A campaign ends, on schedule or by hand",
  "customer.created": "Someone joins through a campaign",
  "customer.consent_changed": "A customer withdraws marketing consent",
  "checkpoint.verified": "A checkpoint visit is verified",
  "reward.claimed": "A customer claims a reward",
  "reward.redeemed": "Staff hand over a claimed reward",
  "coupon.redeemed": "A coupon code is used",
};

export const EXPIRY_ITEMS = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "Never" },
];

export type KeyState = "active" | "expiring" | "expired" | "revoked";

export function keyState(k: ApiKey, now: number): KeyState {
  if (k.revokedAt) return "revoked";
  if (!k.expiresAt) return "active";
  const left = Date.parse(k.expiresAt) - now;
  if (left <= 0) return "expired";
  return left < 30 * 86_400_000 ? "expiring" : "active";
}

const PILL = "inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium";
const TONE = {
  green: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  red: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300",
  grey: "border-border bg-muted text-muted-foreground",
};

export function KeyStateBadge({ state }: { state: KeyState }) {
  const [label, tone] = {
    active: ["Active", TONE.green],
    expiring: ["Expires soon", TONE.amber],
    expired: ["Expired", TONE.grey],
    revoked: ["Revoked", TONE.grey],
  }[state];
  return <span className={cn(PILL, tone)}>{label}</span>;
}

export function EndpointBadge({ e }: { e: WebhookEndpoint }) {
  const [label, tone] =
    e.status === "disabled"
      ? e.autoDisabled
        ? ["Turned off after failures", TONE.red]
        : ["Paused", TONE.grey]
      : e.failureStreak > 0
        ? ["Failing", TONE.amber]
        : ["Active", TONE.green];
  return <span className={cn(PILL, tone)}>{label}</span>;
}

export function DeliveryBadge({ status }: { status: DeliveryStatus }) {
  const [label, tone] = {
    succeeded: ["Delivered", TONE.green],
    failed: ["Failed", TONE.red],
    pending: ["Queued", TONE.grey],
    not_sent: ["Not sent", TONE.amber],
  }[status];
  return <span className={cn(PILL, tone)}>{label}</span>;
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label={label}
      onClick={() =>
        navigator.clipboard.writeText(value).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => toast.error("Couldn’t copy. Select the text and copy it instead."),
        )
      }
    >
      {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
    </Button>
  );
}

/** A secret shown exactly once, straight from the create or rotate response. */
export function SecretReveal({ secret, what }: { secret: string; what: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-md border bg-muted px-2 py-1.5 font-mono text-xs whitespace-nowrap select-all">
          {secret}
        </code>
        <CopyButton value={secret} label={`Copy the ${what}`} />
      </div>
      <p className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        Copy it now and keep it in a secrets manager. It won’t be shown again; Engage OS keeps only
        a hash. If it’s lost, make a new one.
      </p>
    </div>
  );
}

/* ---------- Endpoint form ---------- */

export function WebhookForm({
  initial,
  submitLabel,
  pending,
  disabledReason,
  onSubmit,
  onCancel,
}: {
  initial?: WebhookEndpoint;
  submitLabel: string;
  pending: boolean;
  disabledReason?: string;
  onSubmit: (v: WebhookParsed) => void;
  onCancel: () => void;
}) {
  const { register, control, handleSubmit, formState } = useForm<
    WebhookInput,
    unknown,
    WebhookParsed
  >({
    resolver: zodResolver(WebhookInput),
    defaultValues: {
      url: initial?.url ?? "",
      description: initial?.description ?? "",
      events: initial?.events ?? [],
    },
    mode: "onTouched",
  });
  const errors = formState.errors;
  const { demo } = useWorkspace();
  return (
    <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="wh-url">Endpoint URL</Label>
        <Input
          id="wh-url"
          type="url"
          placeholder="https://example.com/hooks/engage"
          className="font-mono text-xs"
          {...register("url")}
          aria-invalid={!!errors.url}
        />
        <FieldError message={errors.url?.message} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="wh-desc">Description (optional)</Label>
        <Input
          id="wh-desc"
          placeholder="What receives these events"
          {...register("description")}
          aria-invalid={!!errors.description}
        />
        <FieldError message={errors.description?.message} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Events</legend>
        <Controller
          control={control}
          name="events"
          render={({ field }) => (
            <div className="grid gap-2 sm:grid-cols-2">
              {WebhookEvent.options.map((ev) => {
                const unsent = !demo && UNSENT_WEBHOOK_EVENTS.has(ev);
                return (
                  <label
                    key={ev}
                    className={cn(
                      "flex items-start gap-2 rounded-md border p-2 text-sm has-[[data-checked]]:border-primary",
                      unsent ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                    )}
                  >
                    <Checkbox
                      className="mt-0.5"
                      disabled={unsent}
                      checked={field.value.includes(ev)}
                      onCheckedChange={(on) =>
                        field.onChange(
                          on ? [...field.value, ev] : field.value.filter((x) => x !== ev),
                        )
                      }
                    />
                    <span className="min-w-0">
                      <span className="block font-mono text-xs">{ev}</span>
                      <span className="block text-xs text-muted-foreground">
                        {unsent ? "Not sent yet: nothing records this event so far." : EVENTS[ev]}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        />
        <FieldError message={errors.events?.message} />
      </fieldset>
      {disabledReason && <p className="text-xs text-muted-foreground">{disabledReason}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !!disabledReason}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/* ---------- Signature guide ---------- */

export const SIGNATURE_SNIPPET = `import crypto from "node:crypto";

// header: "Engage-Signature: t=1765108800,v1=5f2b..."
export function verify(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  const age = Math.abs(Date.now() / 1000 - Number(parts.t));
  if (!parts.t || !parts.v1 || age > 300) return false; // 5-minute tolerance

  const expected = crypto
    .createHmac("sha256", secret)
    .update(\`\${parts.t}.\${rawBody}\`)
    .digest("hex");
  return (
    expected.length === parts.v1.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))
  );
}`;
