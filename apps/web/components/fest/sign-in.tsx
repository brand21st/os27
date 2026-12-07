"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { safeNext, useAuth } from "@/lib/auth/auth-context";
import { FestButton, FestLoading, FestNotice, FestShell } from "./shell";

type Mode = "sign-in" | "sign-up" | "verify";

const field =
  "h-12 w-full rounded-xl border border-lichen bg-white px-3.5 text-[15px] text-forest-ink outline-none placeholder:text-forest-ink/40 focus-visible:border-moss focus-visible:ring-3 focus-visible:ring-moss/25";

export function SignIn() {
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [mode, setMode] = useState<Mode>("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (auth.status === "signed-in") router.replace(next);
  }, [auth.status, next, router]);

  if (auth.status === "unconfigured") {
    return (
      <FestShell title="Sign in">
        <FestNotice title="Sign-in isn't set up">
          Add NEXT_PUBLIC_INSFORGE_URL and NEXT_PUBLIC_INSFORGE_ANON_KEY to the web app&apos;s
          environment.
        </FestNotice>
      </FestShell>
    );
  }
  if (auth.status !== "signed-out") {
    return (
      <FestShell title="Sign in">
        <FestLoading />
      </FestShell>
    );
  }

  const run = async (fn: () => Promise<{ error?: string; verify?: boolean }>) => {
    setBusy(true);
    setError(null);
    const r = await fn();
    setBusy(false);
    if (r.error) setError(r.error);
    else if (r.verify) setMode("verify");
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "sign-in") void run(() => auth.signIn(email.trim(), password));
    else if (mode === "sign-up") void run(() => auth.signUp(name.trim(), email.trim(), password));
    else void run(() => auth.verifyEmail(email.trim(), code.trim()));
  };

  const heading =
    mode === "sign-in"
      ? "Welcome back"
      : mode === "sign-up"
        ? "Create your passport"
        : "Check your email";

  return (
    <FestShell title="Sign in">
      <h1 className="font-display text-[1.75rem] leading-tight font-extrabold text-forest">
        {heading}
      </h1>
      <p className="mt-1.5 text-sm text-forest-ink/70">
        {mode === "verify"
          ? `We sent a 6-digit code to ${email}. Enter it to finish.`
          : "Your stamps and rewards are saved to your account."}
      </p>

      <form onSubmit={submit} className="mt-6 space-y-3" noValidate>
        {mode === "sign-up" ? (
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-forest">Your name</span>
            <input
              className={field}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              required
            />
          </label>
        ) : null}
        {mode !== "verify" ? (
          <>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-forest">Email</span>
              <input
                className={field}
                type="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-forest">Password</span>
              <input
                className={field}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
                minLength={mode === "sign-up" ? 8 : undefined}
                required
              />
            </label>
          </>
        ) : (
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-forest">Code</span>
            <input
              className={`${field} font-display text-xl tracking-[0.4em]`}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              required
            />
          </label>
        )}

        {error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        ) : null}

        <FestButton type="submit" className="w-full" disabled={busy}>
          {mode === "sign-in" ? "Sign in" : mode === "sign-up" ? "Create account" : "Verify"}
        </FestButton>
      </form>

      {mode !== "verify" ? (
        <>
          <div className="my-5 flex items-center gap-3 text-xs text-forest-ink/50">
            <span className="h-px flex-1 bg-lichen" /> or <span className="h-px flex-1 bg-lichen" />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => auth.signInWithGoogle(next))}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-lichen bg-white text-[15px] font-semibold text-forest outline-none hover:bg-mist focus-visible:ring-3 focus-visible:ring-moss/25"
          >
            Continue with Google
          </button>
          <p className="mt-6 text-center text-sm text-forest-ink/70">
            {mode === "sign-in" ? "New here? " : "Already have an account? "}
            <button
              type="button"
              className="font-semibold text-moss underline-offset-4 hover:underline"
              onClick={() => {
                setError(null);
                setMode(mode === "sign-in" ? "sign-up" : "sign-in");
              }}
            >
              {mode === "sign-in" ? "Create an account" : "Sign in"}
            </button>
          </p>
        </>
      ) : null}
    </FestShell>
  );
}
