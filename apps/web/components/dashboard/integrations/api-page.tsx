"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ChevronRight, KeyRound, Lock, Plus, Webhook } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  ApiKeyInput,
  ApiScope,
  type ApiKey,
  type CreatedApiKey,
  type WebhookEndpoint,
} from "@/lib/dashboard/contracts";
import { MAX_ACTIVE_KEYS, MAX_ENDPOINTS, isKeyActive } from "@/lib/dashboard/demo-integrations";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, relativeTime } from "@/lib/dashboard/format";
import {
  useApiKeys,
  useCreateApiKey,
  useCreateWebhook,
  useRevokeApiKey,
  useWebhooks,
} from "@/lib/dashboard/integration-queries";
import { API_BASE_URL } from "@/lib/dashboard/api";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { Panel } from "../overview/panels";
import { FilterSelect } from "../rewards/shared";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import {
  EXPIRY_ITEMS,
  EndpointBadge,
  KeyStateBadge,
  SCOPES,
  SIGNATURE_SNIPPET,
  SecretReveal,
  WebhookForm,
  keyState,
} from "./shared";

/* ---------- API keys ---------- */

function CreateKeyDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const create = useCreateApiKey();
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const { register, control, handleSubmit, reset, formState } = useForm<ApiKeyInput>({
    resolver: zodResolver(ApiKeyInput),
    defaultValues: { name: "", scopes: [], expiresInDays: "90" },
    mode: "onTouched",
  });
  const errors = formState.errors;
  const close = (v: boolean) => {
    onOpenChange(v);
    if (!v) {
      // Forget the secret as soon as the dialog closes.
      setCreated(null);
      reset();
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Your new key: {created.key.name}</DialogTitle>
              <DialogDescription>
                Send it as <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>.
              </DialogDescription>
            </DialogHeader>
            <SecretReveal secret={created.secret} what="API key" />
            <DialogFooter>
              <DialogClose render={<Button />}>I’ve stored it</DialogClose>
            </DialogFooter>
          </>
        ) : (
          <form
            noValidate
            onSubmit={handleSubmit((v) => create.mutate(v, { onSuccess: setCreated }))}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>Create an API key</DialogTitle>
              <DialogDescription>
                Give each system its own key with only the permissions it needs, so you can revoke
                one without breaking the others.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="key-name">Name</Label>
              <Input
                id="key-name"
                placeholder="e.g. Shop till, Website"
                {...register("name")}
                aria-invalid={!!errors.name}
              />
              <FieldError message={errors.name?.message} />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Permissions</legend>
              <Controller
                control={control}
                name="scopes"
                render={({ field }) => (
                  <div className="space-y-1.5">
                    {ApiScope.options.map((sc) => (
                      <label
                        key={sc}
                        className="flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm has-[[data-checked]]:border-primary"
                      >
                        <Checkbox
                          className="mt-0.5"
                          checked={field.value.includes(sc)}
                          onCheckedChange={(on) =>
                            field.onChange(
                              on ? [...field.value, sc] : field.value.filter((x) => x !== sc),
                            )
                          }
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            {SCOPES[sc].label}
                            <code className="font-mono text-[11px] text-muted-foreground">
                              {sc}
                            </code>
                          </span>
                          <span
                            className={cn(
                              "block text-xs",
                              SCOPES[sc].sensitive
                                ? "text-amber-700 dark:text-amber-300"
                                : "text-muted-foreground",
                            )}
                          >
                            {SCOPES[sc].help}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              />
              <FieldError message={errors.scopes?.message} />
            </fieldset>
            <div className="flex items-center gap-3">
              <Label>Expires after</Label>
              <Controller
                control={control}
                name="expiresInDays"
                render={({ field }) => (
                  <FilterSelect
                    label="Expires after"
                    value={field.value}
                    onChange={field.onChange}
                    items={EXPIRY_ITEMS}
                    className="w-32"
                  />
                )}
              />
            </div>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
              <Button type="submit" disabled={create.isPending}>
                Create key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({ k, onClose }: { k: ApiKey | null; onClose: () => void }) {
  const revoke = useRevokeApiKey();
  return (
    <Dialog open={!!k} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Revoke {k?.name}?</DialogTitle>
          <DialogDescription>
            Requests using <code className="font-mono">{k?.prefix}…</code> start failing straight
            away. This can’t be undone; make a new key if you need access again.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Keep key</DialogClose>
          <Button
            variant="destructive"
            disabled={revoke.isPending}
            onClick={() => k && revoke.mutate(k, { onSuccess: onClose })}
          >
            Revoke key
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function KeysTab({ now }: { now: number }) {
  const { data, error, isPending, refetch } = useApiKeys();
  const can = useCanWrite("integrations");
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);

  if (isPending) return <Skeleton className="h-64" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/api-keys"
        onRetry={() => refetch()}
        className="py-16"
      />
    );

  const live = data.filter((k) => !k.revokedAt);
  const revoked = data.filter((k) => k.revokedAt);
  const active = data.filter((k) => isKeyActive(k, now)).length;
  const full = active >= MAX_ACTIVE_KEYS;
  const reason = !can.allowed
    ? can.reason
    : full
      ? `You have ${MAX_ACTIVE_KEYS} active keys, the most allowed. Revoke one first.`
      : undefined;
  const rows = showRevoked ? [...live, ...revoked] : live;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {active} of {MAX_ACTIVE_KEYS} active keys
        </p>
        <div className="flex items-center gap-2">
          {revoked.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setShowRevoked((v) => !v)}>
              {showRevoked ? "Hide" : "Show"} revoked ({revoked.length})
            </Button>
          )}
          <Button size="sm" disabled={!!reason} onClick={() => setCreating(true)}>
            <Plus /> Create key
          </Button>
        </div>
      </div>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}

      {rows.length === 0 ? (
        <EmptyState className="py-12" title="No API keys yet">
          Create a key to let your own systems read campaigns or redeem coupons.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Key</TableHead>
                <TableHead>Permissions</TableHead>
                <TableHead>Last used</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((k) => {
                const st = keyState(k, now);
                return (
                  <TableRow key={k.id} className={cn(k.revokedAt && "opacity-60")}>
                    <TableCell className="pl-4 align-top">
                      <span className="block text-sm font-medium">{k.name}</span>
                      <code className="block font-mono text-xs text-muted-foreground">
                        {k.prefix}…
                      </code>
                      <span className="block text-xs text-muted-foreground">
                        {k.createdBy} · {formatDate(k.createdAt)}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-xs align-top">
                      <div className="flex flex-wrap gap-1">
                        {k.scopes.map((sc) => (
                          <span
                            key={sc}
                            title={SCOPES[sc].help}
                            className={cn(
                              "rounded border px-1.5 py-0.5 font-mono text-[11px]",
                              SCOPES[sc].sensitive && "border-amber-500/40",
                            )}
                          >
                            {sc}
                          </span>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="align-top text-sm whitespace-nowrap">
                      {k.lastUsedAt ? relativeTime(k.lastUsedAt, now) : "Never"}
                    </TableCell>
                    <TableCell className="align-top text-sm whitespace-nowrap">
                      {k.revokedAt
                        ? `Revoked ${formatDate(k.revokedAt)}`
                        : k.expiresAt
                          ? formatDate(k.expiresAt)
                          : "Never"}
                    </TableCell>
                    <TableCell className="align-top">
                      <KeyStateBadge state={st} />
                    </TableCell>
                    <TableCell className="pr-4 text-right align-top">
                      {!k.revokedAt && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!can.allowed}
                          onClick={() => setRevoking(k)}
                        >
                          Revoke
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Panel title="Using the API">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Base URL</dt>
            <dd className="font-mono text-xs break-all">{API_BASE_URL}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Authentication</dt>
            <dd className="font-mono text-xs">Authorization: Bearer &lt;key&gt;</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Safe retries</dt>
            <dd className="font-mono text-xs">Idempotency-Key: &lt;uuid&gt;</dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          A key acts for this organisation only, as the person who created it, and only within its
          permissions. It stops working if that person leaves. Requests are rate limited per key,
          and each call is logged with the key’s prefix.
        </p>
      </Panel>

      <CreateKeyDialog open={creating} onOpenChange={setCreating} />
      <RevokeDialog k={revoking} onClose={() => setRevoking(null)} />
    </div>
  );
}

/* ---------- Webhooks ---------- */

function AddEndpointDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const create = useCreateWebhook();
  const [created, setCreated] = useState<{ endpoint: WebhookEndpoint; secret: string } | null>(
    null,
  );
  // Remount the form each time the dialog opens so it starts empty.
  const [round, setRound] = useState(0);
  const close = (v: boolean) => {
    onOpenChange(v);
    if (!v) {
      setCreated(null);
      setRound((r) => r + 1);
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{created ? "Endpoint added" : "Add a webhook endpoint"}</DialogTitle>
          <DialogDescription>
            {created
              ? "Use this signing secret to check that requests really come from Engage OS."
              : "Engage OS POSTs a signed JSON body to this URL when the events you pick happen. Failed deliveries are retried with backoff for up to 24 hours."}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <>
            <SecretReveal secret={created.secret} what="signing secret" />
            <DialogFooter>
              <Button
                variant="outline"
                nativeButton={false}
                render={<Link href={`/dashboard/api/webhooks/${created.endpoint.id}`} />}
              >
                Open endpoint
              </Button>
              <DialogClose render={<Button />}>I’ve stored it</DialogClose>
            </DialogFooter>
          </>
        ) : (
          <WebhookForm
            key={round}
            submitLabel="Add endpoint"
            pending={create.isPending}
            onSubmit={(v) => create.mutate(v, { onSuccess: setCreated })}
            onCancel={() => close(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function WebhooksTab({ now }: { now: number }) {
  const { data, error, isPending, refetch } = useWebhooks();
  const can = useCanWrite("integrations");
  const [adding, setAdding] = useState(false);

  if (isPending) return <Skeleton className="h-64" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/webhooks"
        onRetry={() => refetch()}
        className="py-16"
      />
    );

  const reason = !can.allowed
    ? can.reason
    : data.length >= MAX_ENDPOINTS
      ? `You have ${MAX_ENDPOINTS} endpoints, the most allowed. Delete one first.`
      : undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {data.length} of {MAX_ENDPOINTS} endpoints
        </p>
        <Button size="sm" disabled={!!reason} onClick={() => setAdding(true)}>
          <Plus /> Add endpoint
        </Button>
      </div>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}

      {data.length === 0 ? (
        <EmptyState className="py-12" title="No endpoints yet">
          Add one to get told when customers join, claim rewards or redeem coupons.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {data.map((e) => (
            <li key={e.id}>
              <Link
                href={`/dashboard/api/webhooks/${e.id}`}
                className="flex items-center gap-3 p-4 transition-colors hover:bg-muted/40"
              >
                <Webhook className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-xs">{e.url}</span>
                  <span className="block text-xs text-muted-foreground">
                    {e.description ? `${e.description} · ` : ""}
                    {e.events.length} event{e.events.length === 1 ? "" : "s"}
                    {e.lastDelivery &&
                      ` · last delivery ${relativeTime(e.lastDelivery.at, now)}${
                        e.lastDelivery.status === "failed" ? " (failed)" : ""
                      }`}
                    {e.failureStreak > 0 &&
                      e.status === "active" &&
                      ` · ${e.failureStreak} failures in a row`}
                  </span>
                </span>
                <EndpointBadge e={e} />
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Panel title="Verifying signatures">
        <p className="text-sm text-muted-foreground">
          Each request carries an <code className="font-mono">Engage-Signature</code> header with a
          timestamp and an HMAC-SHA256 of <code className="font-mono">timestamp.body</code>, made
          with the endpoint’s signing secret. Check it against the raw body before parsing, and
          reject anything older than five minutes so old requests can’t be replayed.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-md border bg-muted p-3 font-mono text-xs">
          {SIGNATURE_SNIPPET}
        </pre>
        <p className="mt-3 text-xs text-muted-foreground">
          Reply with any 2xx within 10 seconds. Events can arrive more than once or out of order;
          use the event <code className="font-mono">id</code> to skip duplicates. An endpoint that
          fails 20 times in a row is turned off and shows as “Turned off after failures” here.
          Redirects aren’t followed, and failed deliveries retry after 1, 5 and 30 minutes, then 2
          and 6 hours.
        </p>
      </Panel>

      <AddEndpointDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}

/* ---------- Page ---------- */

const TABS = ["keys", "webhooks"] as const;

export function ApiPage() {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = TABS.find((t) => t === params.get("tab")) ?? "keys";

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            API &amp; Webhooks {demo && <DemoBadge />}
          </span>
        }
        description="Connect your own systems: keys for calling Engage OS, webhooks for hearing from it."
      />
      {demo && (
        <p className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
          <Lock className="mt-0.5 size-3.5 shrink-0" />
          Demo mode: keys and secrets made here are examples that only exist in this tab, and no
          webhook requests are sent.
        </p>
      )}
      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params);
          if (v === "keys") next.delete("tab");
          else next.set("tab", String(v));
          router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
        }}
      >
        <TabsList>
          <TabsTrigger value="keys">
            <KeyRound /> API keys
          </TabsTrigger>
          <TabsTrigger value="webhooks">
            <Webhook /> Webhooks
          </TabsTrigger>
        </TabsList>
        <TabsContent value="keys" className="mt-3">
          <KeysTab now={now} />
        </TabsContent>
        <TabsContent value="webhooks" className="mt-3">
          <WebhooksTab now={now} />
        </TabsContent>
      </Tabs>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 size-3.5 shrink-0" />
        Needs the integrations.manage permission (owners and admins), checked by the API. Every
        change here is written to the audit log.
      </p>
    </div>
  );
}
