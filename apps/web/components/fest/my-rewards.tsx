"use client";

import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { pushSupported, usePushConfig, usePushStatus, useSetPush } from "@/lib/fest/push";
import { useMyClaims, useMyWallets, useRotateClaimToken, type FestClaim } from "@/lib/fest/queries";
import { festError } from "./errors";
import { FestButton, FestLinkButton, FestLoading, FestNotice, FestShell } from "./shell";

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });

const STATUS: Record<string, string> = {
  claimed: "Ready to collect",
  redeemed: "Collected",
  expired: "Expired",
  cancelled: "Cancelled",
};

/** `/me`: points per organiser and every reward the visitor has claimed. */
export function MyRewards() {
  const { status, signOut, user } = useAuth();
  const wallets = useMyWallets();
  const claims = useMyClaims();

  if (status === "signed-out") {
    return (
      <FestShell title="My rewards">
        <FestNotice
          title="Sign in to see your rewards"
          action={<FestLinkButton href="/sign-in?next=/me">Sign in</FestLinkButton>}
        />
      </FestShell>
    );
  }
  if (status === "loading" || wallets.isPending || claims.isPending) {
    return (
      <FestShell title="My rewards">
        <FestLoading />
      </FestShell>
    );
  }
  if (wallets.isError || claims.isError) {
    return (
      <FestShell title="My rewards">
        <FestNotice title="Couldn't load your rewards">
          {festError(wallets.error ?? claims.error)}
        </FestNotice>
      </FestShell>
    );
  }

  const ready = claims.data.items.filter((c) => c.status === "claimed");
  const past = claims.data.items.filter((c) => c.status !== "claimed");

  return (
    <FestShell title="My rewards">
      <h1 className="font-display text-[1.75rem] leading-tight font-extrabold text-forest">
        {user?.name ? `Hi ${user.name.split(" ")[0]}` : "My rewards"}
      </h1>

      <section aria-labelledby="points" className="mt-5">
        <h2 id="points" className="sr-only">
          Points
        </h2>
        {wallets.data.items.length === 0 ? (
          <p className="text-sm text-forest-ink/70">
            No points yet. Scan a stall&apos;s passport code to earn your first stamp.
          </p>
        ) : (
          <ul className="space-y-2">
            {wallets.data.items.map((w) => (
              <li
                key={w.organizationId}
                className="flex items-baseline justify-between rounded-2xl bg-forest px-4 py-3 text-mist"
              >
                <span className="truncate text-sm">{w.organizationName}</span>
                <span className="font-display text-2xl font-extrabold text-turmeric tabular-nums">
                  {w.balance}
                  <span className="ml-1 text-sm font-medium text-mist/70">points</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Notifications
        organizations={wallets.data.items.map((w) => ({
          id: w.organizationId,
          name: w.organizationName,
        }))}
      />

      <section aria-labelledby="ready" className="mt-8">
        <h2 id="ready" className="font-display text-lg font-bold text-forest">
          Ready to collect
        </h2>
        {ready.length === 0 ? (
          <p className="mt-2 text-sm text-forest-ink/70">
            Rewards you claim from a passport show up here until you collect them.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {ready.map((c) => (
              <ReadyClaim key={c.id} claim={c} />
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 ? (
        <section aria-labelledby="past" className="mt-8">
          <h2 id="past" className="font-display text-lg font-bold text-forest">
            Earlier
          </h2>
          <ul className="mt-2 divide-y divide-lichen">
            {past.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-2.5 text-sm">
                <span className="truncate">{c.reward.name}</span>
                <span className="shrink-0 text-forest-ink/60">
                  {STATUS[c.status] ?? c.status}
                  {c.redeemedAt ? `, ${dateFmt.format(new Date(c.redeemedAt))}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <button
        type="button"
        onClick={() => void signOut()}
        className="mt-10 text-sm text-forest-ink/60 underline-offset-4 hover:underline"
      >
        Sign out
      </button>
    </FestShell>
  );
}

function ReadyClaim({ claim }: { claim: FestClaim }) {
  const router = useRouter();
  const rotate = useRotateClaimToken();
  const inPerson = claim.fulfilment === "pickup" || claim.staffCode;
  return (
    <li className="rounded-2xl border border-lichen bg-white p-4">
      <p className="font-semibold text-forest">{claim.reward.name}</p>
      <p className="mt-0.5 text-xs text-forest-ink/60">
        Collect by {dateFmt.format(new Date(claim.expiresAt))}
      </p>
      {claim.staffCode ? (
        <p className="mt-3 text-sm text-forest-ink/70">
          Staff code{" "}
          <span className="font-display text-lg font-extrabold tracking-[0.18em] text-forest">
            {claim.staffCode}
          </span>
        </p>
      ) : null}
      {inPerson ? (
        <FestButton
          className="mt-3 w-full"
          disabled={rotate.isPending}
          onClick={() =>
            rotate.mutate(claim.id, {
              onSuccess: (r) => router.push(`/r/${encodeURIComponent(r.redemptionToken)}`),
            })
          }
        >
          {rotate.isPending ? "Preparing pass…" : "Show reward pass"}
        </FestButton>
      ) : null}
      {rotate.isError ? (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {festError(rotate.error)}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Notifications per organization, off until the customer turns them on. Hidden when this
 * browser can't do web push or the platform has no push keys.
 */
function Notifications({ organizations }: { organizations: { id: string; name: string }[] }) {
  const config = usePushConfig();
  const available = pushSupported() && config.data?.available === true;
  const status = usePushStatus(available);
  const setPush = useSetPush(config.data?.publicKey ?? null);
  if (!available || organizations.length === 0) return null;
  const on = new Set(status.data ?? []);
  return (
    <section aria-labelledby="notifications" className="mt-8">
      <h2 id="notifications" className="font-display text-lg font-bold text-forest">
        Notifications
      </h2>
      <p className="mt-1 text-sm text-forest-ink/70">
        Get updates on this device about your passports. Turn them off here or from any
        notification.
      </p>
      <ul className="mt-3 space-y-2">
        {organizations.map((o) => {
          const checked = on.has(o.id);
          const busy = setPush.isPending && setPush.variables?.organizationId === o.id;
          return (
            <li
              key={o.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-forest/15 px-4 py-3"
            >
              <span className="truncate text-sm">{o.name}</span>
              <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={`Notifications from ${o.name}`}
                disabled={status.isPending || busy}
                onClick={() => setPush.mutate({ organizationId: o.id, on: !checked })}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                  checked ? "bg-forest" : "bg-forest/20"
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform ${
                    checked ? "translate-x-5" : ""
                  }`}
                />
              </button>
            </li>
          );
        })}
      </ul>
      {setPush.isError ? (
        <p className="mt-2 text-sm text-red-700" role="alert">
          {setPush.error instanceof Error ? setPush.error.message : "Something went wrong."}
        </p>
      ) : null}
    </section>
  );
}
