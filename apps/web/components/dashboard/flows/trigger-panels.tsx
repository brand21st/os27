"use client";

import { Check, Copy, KeyRound, Play } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { API_BASE_URL } from "@/lib/dashboard/api";
import {
  useCampaignFlow,
  useCreateSigningSecret,
  useCreateWebhookKey,
  useSigningSecret,
  useStartJourneys,
  useWebhookKey,
} from "@/lib/dashboard/flow-queries";
import { useWorkspace } from "../workspace-context";
import { SegmentPicker } from "./step-pickers";

/** Steps that use purchases reported through the journey webhook (phase 9). */
const PURCHASE_STEPS = new Set([
  "condition.purchase_status",
  "analytics.revenue",
  "reward.coupon",
  "reward.discount",
]);

/**
 * Extra controls for triggers that someone has to set in motion (phase 8), and the purchase
 * webhook for steps that use reported purchases (phase 9).
 */
export function TriggerPanel({
  campaignId,
  nodeType,
  readOnly,
}: {
  campaignId: string;
  nodeType: string;
  readOnly: boolean;
}) {
  if (nodeType === "trigger.manual") {
    return <ManualStartPanel campaignId={campaignId} readOnly={readOnly} />;
  }
  if (nodeType === "trigger.webhook" || nodeType === "trigger.purchase") {
    return (
      <WebhookPanel
        campaignId={campaignId}
        purchase={nodeType === "trigger.purchase"}
        readOnly={readOnly}
      />
    );
  }
  if (nodeType === "trigger.link_click") {
    return <TrackedLinkPanel campaignId={campaignId} />;
  }
  if (nodeType === "trigger.form_submission") {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        People who joined see this form on the campaign page. Each person can send it once, and
        their journey starts when they do.
      </p>
    );
  }
  if (nodeType === "automation.webhook_request") {
    return <SigningSecretPanel campaignId={campaignId} readOnly={readOnly} />;
  }
  if (PURCHASE_STEPS.has(nodeType)) {
    return <WebhookPanel campaignId={campaignId} purchase step readOnly={readOnly} />;
  }
  if (nodeType === "trigger.scheduled" || nodeType === "trigger.qr_scan") {
    return (
      <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
        Only people who joined the campaign start, once each. Someone who already has a journey in
        this campaign isn’t started again.
      </p>
    );
  }
  return null;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border p-3" aria-label={title}>
      <p className="text-xs font-semibold">{title}</p>
      {children}
    </section>
  );
}

function ManualStartPanel({ campaignId, readOnly }: { campaignId: string; readOnly: boolean }) {
  const { demo } = useWorkspace();
  const flow = useCampaignFlow(campaignId);
  const start = useStartJourneys(campaignId);
  const [segmentId, setSegmentId] = useState("");
  const live = !!flow.data?.publishedVersion;

  if (demo) {
    return (
      <Section title="Start the journey">
        <p className="text-xs text-muted-foreground">
          Starting journeys by hand needs a signed-in workspace. In demo mode, everyone who joined
          is shown as started.
        </p>
      </Section>
    );
  }
  return (
    <Section title="Start the journey">
      <p className="text-xs text-muted-foreground">
        Starts the live version for people who joined and haven’t started it yet.
        {flow.data?.hasUnpublishedChanges && live
          ? " Changes you haven’t published don’t apply."
          : ""}
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="manual-start-segment" className="text-xs">
          Who
        </Label>
        <SegmentPicker
          id="manual-start-segment"
          value={segmentId}
          invalid={false}
          disabled={readOnly || start.isPending}
          optional
          onChange={setSegmentId}
        />
        <p className="text-[11px] text-muted-foreground">
          {segmentId ? "Only members of this segment." : "“None”: everyone who joined."}
        </p>
      </div>
      <Button
        size="sm"
        className="w-full"
        disabled={readOnly || !live || start.isPending}
        onClick={() => start.mutate(segmentId || null)}
      >
        <Play />
        {start.isPending ? "Starting…" : "Start now"}
      </Button>
      {!live && <p className="text-[11px] text-muted-foreground">Publish the flow first.</p>}
      {readOnly && live && (
        <p className="text-[11px] text-muted-foreground">
          Only campaign managers can start journeys.
        </p>
      )}
    </Section>
  );
}

/** The campaign's tracked link (phase 11): share it in posts, messages or printed codes. */
function TrackedLinkPanel({ campaignId }: { campaignId: string }) {
  const { demo } = useWorkspace();
  const flow = useCampaignFlow(campaignId);
  const live = !!flow.data?.publishedVersion;
  const address =
    typeof window === "undefined" ? "" : `${window.location.origin}/c/${campaignId}/go`;
  return (
    <Section title="Tracked link">
      <div className="flex items-center gap-1.5">
        <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-[11px]">
          {address}
        </code>
        <CopyButton text={address} label="Copy the tracked link" />
      </div>
      <p className="text-[11px] text-muted-foreground">
        Opening it starts the journey for someone signed in who joined the campaign, once each, then
        takes them on. Anyone else lands on the campaign page, where they can join and open the link
        again.
      </p>
      {demo ? (
        <p className="text-[11px] text-muted-foreground">
          In demo mode, everyone who joined is shown as having opened it an hour later.
        </p>
      ) : !live ? (
        <p className="text-[11px] text-muted-foreground">
          It works once the flow and the campaign are published.
        </p>
      ) : null}
    </Section>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          },
          () => toast.error("Couldn’t copy. Select the text and copy it instead."),
        );
      }}
    >
      {done ? <Check /> : <Copy />}
    </Button>
  );
}

function WebhookPanel({
  campaignId,
  purchase,
  step = false,
  readOnly,
}: {
  campaignId: string;
  purchase: boolean;
  /** Shown on a step rather than the trigger: purchases are reported, not started. */
  step?: boolean;
  readOnly: boolean;
}) {
  const { demo } = useWorkspace();
  const key = useWebhookKey(campaignId);
  const create = useCreateWebhookKey(campaignId);
  const [fresh, setFresh] = useState<string | null>(null);
  const url = `${API_BASE_URL}/public/journeys/${campaignId}/webhook`;
  const example = purchase
    ? `{ "type": "purchase", "email": "…", "amount": 24.5, "currency": "EUR", "orderId": "A-1001", "couponCode": "K7M2QX" }`
    : `{ "email": "…" }`;
  const title = step ? "Purchases from your till" : "Webhook";

  if (demo) {
    return (
      <Section title={title}>
        <p className="text-xs text-muted-foreground">
          {step
            ? "Webhook keys need a signed-in workspace. In demo mode, about half of the customers are shown as buying."
            : "Webhook keys need a signed-in workspace. In demo mode, everyone who joined is shown as started."}
        </p>
      </Section>
    );
  }
  return (
    <Section title={title}>
      <p className="text-xs text-muted-foreground">
        {step ? "This step uses purchases your till reports. " : ""}Your system sends a POST to this
        address with the key as{" "}
        <code className="rounded bg-muted px-1">Authorization: Bearer &lt;key&gt;</code>. Name the
        customer by <code className="rounded bg-muted px-1">email</code> or{" "}
        <code className="rounded bg-muted px-1">customerId</code>; they must have joined the
        campaign.
        {purchase
          ? " Each order id counts once. An optional couponCode redeems that customer’s coupon when the purchase meets its minimum spend."
          : ""}
      </p>
      <div className="flex items-center gap-1">
        <code
          className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-1 text-[11px]"
          title={url}
        >
          {url}
        </code>
        <CopyButton text={url} label="Copy webhook address" />
      </div>
      <p className="text-[11px] text-muted-foreground">
        Body: <code className="break-all">{example}</code>
      </p>

      {fresh ? (
        <div className="space-y-1 rounded-md bg-amber-500/10 p-2">
          <p className="text-[11px] font-medium text-amber-900">
            Copy this key now. It won’t be shown again.
          </p>
          <div className="flex items-center gap-1">
            <code className="min-w-0 flex-1 break-all text-[11px]">{fresh}</code>
            <CopyButton text={fresh} label="Copy webhook key" />
          </div>
        </div>
      ) : key.isPending ? (
        <p className="text-[11px] text-muted-foreground">Checking the key…</p>
      ) : key.isError ? (
        <p className="text-[11px] text-destructive">
          {readOnly ? "Only campaign managers can see the key." : "The key couldn’t be loaded."}
        </p>
      ) : key.data?.configured ? (
        <p className="text-[11px] text-muted-foreground">
          Key ending <span className="font-mono">…{key.data.hint}</span>, created{" "}
          {new Date(key.data.createdAt!).toLocaleDateString()}.
        </p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          No key yet. Calls are refused until you create one.
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        disabled={readOnly || create.isPending || key.isError}
        onClick={() => {
          if (
            key.data?.configured &&
            !window.confirm("Create a new key? The current key stops working right away.")
          ) {
            return;
          }
          create.mutate(undefined, { onSuccess: (r) => setFresh(r.key) });
        }}
      >
        <KeyRound />
        {create.isPending ? "Creating…" : key.data?.configured ? "Replace key" : "Create key"}
      </Button>
      <p className="text-[11px] text-muted-foreground">
        Calls work once this journey is published.
      </p>
    </Section>
  );
}

/**
 * The campaign's signing secret for "Webhook request" steps (phase 10). Each call carries
 * `Engage-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">` so the receiver can
 * check it came from us. Publishing is blocked until a secret exists.
 */
function SigningSecretPanel({ campaignId, readOnly }: { campaignId: string; readOnly: boolean }) {
  const { demo } = useWorkspace();
  const secret = useSigningSecret(campaignId);
  const create = useCreateSigningSecret(campaignId);
  const [fresh, setFresh] = useState<string | null>(null);
  const title = "Signing secret";

  if (demo) {
    return (
      <Section title={title}>
        <p className="text-xs text-muted-foreground">
          Signing secrets need a signed-in workspace. In demo mode, nothing is sent and calls are
          shown as delivered.
        </p>
      </Section>
    );
  }
  return (
    <Section title={title}>
      <p className="text-xs text-muted-foreground">
        Each call is a POST with a JSON body and the header{" "}
        <code className="rounded bg-muted px-1">Engage-Signature: t=…,v1=…</code>: an HMAC-SHA256 of{" "}
        <code className="rounded bg-muted px-1">&lt;t&gt;.&lt;body&gt;</code> with this secret.
        Check it, and reject old timestamps. Answer with a 2xx within 10 seconds; server errors are
        retried twice. Redirects aren’t followed, and private network addresses are refused.
      </p>
      {fresh ? (
        <div className="space-y-1 rounded-md bg-amber-500/10 p-2">
          <p className="text-[11px] font-medium text-amber-900">
            Copy this secret now. It won’t be shown again.
          </p>
          <div className="flex items-center gap-1">
            <code className="min-w-0 flex-1 break-all text-[11px]">{fresh}</code>
            <CopyButton text={fresh} label="Copy signing secret" />
          </div>
        </div>
      ) : secret.isPending ? (
        <p className="text-[11px] text-muted-foreground">Checking the secret…</p>
      ) : secret.isError ? (
        <p className="text-[11px] text-destructive">
          {readOnly
            ? "Only campaign managers can see the secret."
            : "The secret couldn’t be loaded."}
        </p>
      ) : secret.data?.configured ? (
        <p className="text-[11px] text-muted-foreground">
          Secret ending <span className="font-mono">…{secret.data.hint}</span>, created{" "}
          {new Date(secret.data.createdAt!).toLocaleDateString()}.
        </p>
      ) : (
        <p className="text-[11px] text-amber-800">
          No secret yet. The flow can’t be published until you create one.
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        disabled={readOnly || create.isPending || secret.isError}
        onClick={() => {
          if (
            secret.data?.configured &&
            !window.confirm(
              "Create a new secret? Calls are signed with the new one right away, so update your receiver too.",
            )
          ) {
            return;
          }
          create.mutate(undefined, { onSuccess: (r) => setFresh(r.secret) });
        }}
      >
        <KeyRound />
        {create.isPending
          ? "Creating…"
          : secret.data?.configured
            ? "Replace secret"
            : "Create secret"}
      </Button>
    </Section>
  );
}
