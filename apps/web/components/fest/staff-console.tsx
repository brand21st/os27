"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth/auth-context";
import { apiFetch } from "@/lib/dashboard/api";
import { cn } from "@/lib/utils";
import { festError } from "./errors";
import { FestButton, FestLinkButton, FestLoading, FestNotice, FestShell } from "./shell";
import { QrImage } from "./qr-image";

interface Org {
  id: string;
  name: string;
}
interface StaffCheckpoint {
  id: string;
  name: string;
  status: string;
  campaign: { id: string; name: string; status: string; verification?: string };
  location: { id: string; name: string };
  business: { id: string; name: string };
  verifiedVisits: number;
}
interface PendingClaim {
  id: string;
  shortCode: string;
  customerLabel: string;
  expiresAt: string;
}
interface LookedUpClaim {
  id: string;
  reward: { id: string; name: string; type: string };
  fulfilment: string;
  customerLabel: string;
  status: string;
  expiresAt: string;
  pointsSpent: number;
  redeemAtLocationIds: string[];
}

const ROTATE_TTL = 60;
const ROTATE_EARLY_MS = 10_000;

/**
 * `/staff`: the merchant's screen at a stall. It shows the rotating passport code visitors
 * scan, confirms visit requests, and redeems reward passes.
 */
export function StaffConsole() {
  const { status } = useAuth();
  const pathname = usePathname();
  const [orgId, setOrgId] = useState("");
  const [checkpointId, setCheckpointId] = useState("");
  const [tab, setTab] = useState<"stamp" | "redeem">("stamp");

  const orgs = useQuery({
    queryKey: ["staff", "orgs"],
    enabled: status === "signed-in",
    queryFn: () => apiFetch<{ items: Org[] }>("/organizations", { org: null }),
  });
  const org = orgs.data?.items.find((o) => o.id === orgId) ?? orgs.data?.items[0];

  const checkpoints = useQuery({
    queryKey: ["staff", "checkpoints", org?.id],
    enabled: !!org,
    queryFn: () => apiFetch<{ items: StaffCheckpoint[] }>("/checkpoints", { org: org!.id }),
  });
  const live = useMemo(
    () =>
      (checkpoints.data?.items ?? []).filter(
        (c) => c.status === "active" && ["active", "scheduled"].includes(c.campaign.status),
      ),
    [checkpoints.data],
  );
  const checkpoint = live.find((c) => c.id === checkpointId) ?? live[0];

  if (status === "signed-out") {
    return (
      <FestShell title="Stall screen">
        <FestNotice
          title="Sign in with your staff account"
          action={
            <FestLinkButton href={`/sign-in?next=${encodeURIComponent(pathname)}`}>
              Sign in
            </FestLinkButton>
          }
        />
      </FestShell>
    );
  }
  if (status === "loading" || orgs.isPending) {
    return (
      <FestShell title="Stall screen">
        <FestLoading />
      </FestShell>
    );
  }
  if (orgs.isError) {
    return (
      <FestShell title="Stall screen">
        <FestNotice title="Couldn't load your organisations">{festError(orgs.error)}</FestNotice>
      </FestShell>
    );
  }
  if (!org) {
    return (
      <FestShell title="Stall screen">
        <FestNotice title="You're not staff anywhere yet">
          Ask the festival organiser to add you to your stall.
        </FestNotice>
      </FestShell>
    );
  }

  return (
    <FestShell title="Stall screen" wide>
      <div className="flex flex-wrap items-end gap-3">
        {orgs.data.items.length > 1 ? (
          <Select
            label="Organisation"
            value={org.id}
            onChange={(v) => {
              setOrgId(v);
              setCheckpointId("");
            }}
            options={orgs.data.items.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        {live.length > 0 ? (
          <Select
            label="Stall"
            value={checkpoint?.id ?? ""}
            onChange={setCheckpointId}
            options={live.map((c) => ({
              value: c.id,
              label: `${c.business.name} · ${c.campaign.name}`,
            }))}
          />
        ) : null}
      </div>

      <div
        role="tablist"
        aria-label="Stall tasks"
        className="mt-5 flex gap-1 rounded-xl bg-lichen/60 p-1"
      >
        {(
          [
            ["stamp", "Stamp passports"],
            ["redeem", "Hand over rewards"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "h-10 flex-1 rounded-lg text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-moss",
              tab === id ? "bg-white text-forest shadow-sm" : "text-forest-ink/70",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-6">
        {tab === "redeem" ? (
          <RedeemPanel orgId={org.id} locationId={checkpoint?.location.id} />
        ) : checkpoints.isPending ? (
          <FestLoading />
        ) : checkpoints.isError ? (
          <FestNotice title="Couldn't load stalls">{festError(checkpoints.error)}</FestNotice>
        ) : !checkpoint ? (
          <FestNotice title="No live passport at your stalls">
            Stalls appear here once the organiser publishes a passport that includes them.
          </FestNotice>
        ) : (
          <StampPanel orgId={org.id} checkpoint={checkpoint} />
        )}
      </div>
    </FestShell>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="block min-w-[14rem] flex-1">
      <span className="mb-1 block text-sm font-medium text-forest">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 w-full rounded-xl border border-lichen bg-white px-3 text-[15px] text-forest-ink outline-none focus-visible:border-moss focus-visible:ring-3 focus-visible:ring-moss/25"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/* ---------- Stamping ---------- */

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function StampPanel({ orgId, checkpoint }: { orgId: string; checkpoint: StaffCheckpoint }) {
  const now = useNow();
  // A fresh single-use token about 10 s before the current one expires.
  const token = useQuery({
    queryKey: ["staff", "token", orgId, checkpoint.id],
    queryFn: () =>
      apiFetch<{ token: string; expiresAt: string; verifyUrl: string }>(
        `/checkpoints/${checkpoint.id}/tokens`,
        { org: orgId, method: "POST", body: JSON.stringify({ ttlSeconds: ROTATE_TTL }) },
      ),
    staleTime: Infinity,
    gcTime: 0,
    refetchInterval: (q) => {
      const exp = q.state.data ? Date.parse(q.state.data.expiresAt) : 0;
      return Math.max(1000, exp - Date.now() - ROTATE_EARLY_MS);
    },
    refetchIntervalInBackground: false,
  });

  const left = token.data
    ? Math.max(0, Math.round((Date.parse(token.data.expiresAt) - now) / 1000))
    : null;

  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,22rem)_1fr]">
      <section aria-labelledby="code" className="rounded-2xl bg-forest p-5 text-mist">
        <h2 id="code" className="font-display text-lg font-bold">
          Scan to collect a stamp
        </h2>
        <p className="mt-1 text-sm text-mist/75">
          {checkpoint.business.name}, {checkpoint.location.name}
        </p>
        <div className="mt-4 rounded-xl bg-white p-3">
          {token.data ? (
            <QrImage
              value={token.data.verifyUrl}
              label={`Passport code for ${checkpoint.business.name}`}
              className="block w-full"
            />
          ) : (
            <div className="grid aspect-square place-items-center text-sm text-forest-ink/60">
              {token.isError ? festError(token.error) : "Preparing code…"}
            </div>
          )}
        </div>
        <p className="mt-3 text-center text-sm text-mist/80 tabular-nums" aria-live="off">
          {left === null ? "" : `New code in ${Math.max(0, left - ROTATE_EARLY_MS / 1000)} s`}
        </p>
        <p className="mt-4 text-sm text-mist/75">
          {checkpoint.verifiedVisits} stamps given at this stall so far.
        </p>
      </section>
      <PendingClaims orgId={orgId} checkpointId={checkpoint.id} />
    </div>
  );
}

function PendingClaims({ orgId, checkpointId }: { orgId: string; checkpointId: string }) {
  const qc = useQueryClient();
  const claims = useQuery({
    queryKey: ["staff", "claims", orgId, checkpointId],
    queryFn: () =>
      apiFetch<{ items: PendingClaim[] }>(`/checkpoints/${checkpointId}/claims`, { org: orgId }),
    refetchInterval: 4000,
  });
  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "confirm" | "reject" }) =>
      apiFetch(`/visit-claims/${id}/${action}`, { org: orgId, method: "POST", body: "{}" }),
    onSuccess: (_d, v) => {
      toast.success(v.action === "confirm" ? "Stamp confirmed" : "Request declined");
      void qc.invalidateQueries({ queryKey: ["staff", "claims"] });
    },
    onError: (e) => toast.error(festError(e)),
  });

  return (
    <section aria-labelledby="requests">
      <h2 id="requests" className="font-display text-lg font-bold text-forest">
        Stamp requests
      </h2>
      <p className="mt-1 text-sm text-forest-ink/70">
        Visitors who scanned your printed sign show you a 4-digit code. Confirm it only if it
        matches their screen.
      </p>
      {claims.isError ? (
        <p className="mt-4 text-sm text-red-800">{festError(claims.error)}</p>
      ) : (claims.data?.items.length ?? 0) === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-lichen px-4 py-6 text-center text-sm text-forest-ink/60">
          No requests waiting.
        </p>
      ) : (
        <ul className="mt-4 space-y-2" aria-live="polite">
          {claims.data!.items.map((c) => (
            <li
              key={c.id}
              className="flex items-center gap-3 rounded-xl border border-lichen bg-white px-4 py-3"
            >
              <span className="font-display text-2xl font-extrabold tracking-[0.12em] text-forest tabular-nums">
                {c.shortCode}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-forest-ink/70">
                {c.customerLabel}
              </span>
              <FestButton
                variant="quiet"
                className="h-10 px-3"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ id: c.id, action: "reject" })}
              >
                Decline
              </FestButton>
              <FestButton
                className="h-10 px-4"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ id: c.id, action: "confirm" })}
              >
                Confirm
              </FestButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ---------- Redeeming ---------- */

/** Accepts a 6-character staff code, a pass URL (`…/r/<token>`) or a bare token. */
export function parseRedeemInput(raw: string): { code: string } | { token: string } | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^[A-Za-z0-9]{6}$/.test(v)) return { code: v.toUpperCase() };
  const m = v.match(/\/r\/([^/?#\s]+)/);
  const token = m ? decodeURIComponent(m[1]!) : v;
  return token.length >= 20 ? { token } : null;
}

function RedeemPanel({ orgId, locationId }: { orgId: string; locationId: string | undefined }) {
  const [input, setInput] = useState("");
  const [match, setMatch] = useState<{
    key: { code: string } | { token: string };
    claim: LookedUpClaim;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const lookup = useMutation({
    mutationFn: (key: { code: string } | { token: string }) =>
      apiFetch<LookedUpClaim>("/redemptions/lookup", { org: orgId, query: key }),
    onSuccess: (claim, key) => {
      setMatch({ key, claim });
      setError(null);
    },
    onError: (e) => {
      setMatch(null);
      setError(festError(e));
    },
  });
  const redeem = useMutation({
    mutationFn: () => {
      const key = match!.key;
      return apiFetch("/redemptions", {
        org: orgId,
        method: "POST",
        body: JSON.stringify({
          ...("code" in key ? { staffCode: key.code } : { token: key.token }),
          locationId: match!.claim.fulfilment === "pickup" ? (locationId ?? null) : null,
        }),
      });
    },
    onSuccess: () => {
      toast.success(`${match!.claim.reward.name} handed over`);
      setMatch(null);
      setInput("");
    },
    onError: (e) => setError(festError(e)),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const key = parseRedeemInput(input);
    if (!key) {
      setError("Enter the 6-character staff code, or paste the reward pass link.");
      return;
    }
    lookup.mutate(key);
  };

  const wrongPlace =
    match &&
    match.claim.fulfilment === "pickup" &&
    match.claim.redeemAtLocationIds.length > 0 &&
    (!locationId || !match.claim.redeemAtLocationIds.includes(locationId));

  return (
    <div className="mx-auto max-w-md">
      <form onSubmit={submit} className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-forest">
            Staff code or reward pass link
          </span>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="h-12 w-full rounded-xl border border-lichen bg-white px-3.5 font-display text-lg tracking-[0.12em] text-forest-ink outline-none focus-visible:border-moss focus-visible:ring-3 focus-visible:ring-moss/25"
          />
        </label>
        <FestButton type="submit" className="w-full" disabled={lookup.isPending}>
          {lookup.isPending ? "Checking…" : "Check reward"}
        </FestButton>
      </form>

      {error ? (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      {match ? (
        <div className="mt-5 rounded-2xl border border-lichen bg-white p-5">
          <p className="font-display text-xl font-bold text-forest">{match.claim.reward.name}</p>
          <p className="mt-1 text-sm text-forest-ink/70">For {match.claim.customerLabel}</p>
          {match.claim.status !== "claimed" ? (
            <p className="mt-4 text-sm font-medium text-red-800">
              {match.claim.status === "redeemed"
                ? "Already handed over. Don't give it again."
                : `This reward is ${match.claim.status}.`}
            </p>
          ) : wrongPlace ? (
            <p className="mt-4 text-sm font-medium text-red-800">
              This reward is collected at a different stall.
            </p>
          ) : (
            <FestButton
              className="mt-4 w-full"
              disabled={redeem.isPending}
              onClick={() => redeem.mutate()}
            >
              {redeem.isPending ? "Saving…" : "Hand over and mark collected"}
            </FestButton>
          )}
        </div>
      ) : null}
    </div>
  );
}
