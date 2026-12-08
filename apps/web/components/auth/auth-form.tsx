"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { authReturnUrl, safeNext, takeOAuthNext, useAuth } from "@/lib/auth/auth-context";
import { ctaClasses } from "@/lib/cta";
import { cn } from "@/lib/utils";

type Mode = "login" | "signup";
type Step = "form" | "verify";

const field =
  "h-11 w-full rounded-xl border border-black/10 bg-white px-3.5 text-[15px] text-ink outline-none transition-shadow placeholder:text-graphite/60 focus-visible:border-violet focus-visible:ring-3 focus-visible:ring-violet/20 aria-invalid:border-red-500";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.23 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.6 10.6 0 0 0 12 1 11 11 0 0 0 2.18 7.05l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
      />
    </svg>
  );
}

/**
 * Business login and signup for Engage OS (the dashboard). Visitors at a festival use the
 * phone-first `/sign-in` passport screen instead; both share the same InsForge account.
 */
export function AuthForm({ mode }: { mode: Mode }) {
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"), "/dashboard");
  const isSignup = mode === "signup";

  // Link-based email verification lands back here with ?insforge_status=…
  const linkStatus =
    params.get("insforge_type") === "verify_email" ? params.get("insforge_status") : null;

  const [step, setStep] = useState<Step>("form");
  const [name, setName] = useState("");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(
    linkStatus === "error"
      ? (params.get("insforge_error") ?? "That verification link didn't work.")
      : null,
  );
  const [notice, setNotice] = useState<string | null>(
    linkStatus === "success"
      ? "Email verified. Log in to continue."
      : params.get("ended")
        ? "You were signed out on this device. Log in again to continue."
        : null,
  );
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState<"submit" | "google" | "resend" | null>(null);

  // Runs once per sign-in; the ref survives React's dev double-run of effects.
  const forwarded = useRef(false);
  useEffect(() => {
    if (auth.status !== "signed-in" || forwarded.current) return;
    forwarded.current = true;
    router.replace(takeOAuthNext() ?? next);
  }, [auth.status, next, router]);

  // Email links must return to the exact allow-listed /login URL, so no query string.
  const verifyRedirect = () => (typeof window === "undefined" ? undefined : authReturnUrl());

  const problems = {
    name: isSignup && !name.trim() ? "Enter your name." : null,
    email: !EMAIL.test(email.trim()) ? "Enter a valid email address." : null,
    password:
      step === "form" && (isSignup ? password.length < MIN_PASSWORD : !password)
        ? isSignup
          ? `Use at least ${MIN_PASSWORD} characters.`
          : "Enter your password."
        : null,
    code: step === "verify" && code.length !== 6 ? "Enter the 6-digit code." : null,
  };
  const invalid = Object.values(problems).some(Boolean);
  const show = (k: keyof typeof problems) => (touched ? problems[k] : null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (invalid) return;
    setBusy("submit");
    setError(null);
    setNotice(null);
    const r =
      step === "verify"
        ? await auth.verifyEmail(email.trim(), code)
        : isSignup
          ? await auth.signUp(name.trim(), email.trim(), password, verifyRedirect())
          : await auth.signIn(email.trim(), password);
    setBusy(null);
    if (r.error) setError(r.error);
    else if ("verify" in r && r.verify) {
      setTouched(false);
      setStep("verify");
      if (!isSignup) {
        // Login of an unverified account: send a fresh code so they have one to type.
        await auth.resendVerification(email.trim(), verifyRedirect());
      }
    }
  };

  const resend = async () => {
    setBusy("resend");
    setError(null);
    const r = await auth.resendVerification(email.trim(), verifyRedirect());
    setBusy(null);
    if (r.error) setError(r.error);
    else setNotice(`We sent a new code to ${email.trim()}.`);
  };

  const google = async () => {
    setBusy("google");
    setError(null);
    const r = await auth.signInWithGoogle(next);
    // On success the browser navigates away; only an error comes back here.
    setBusy(null);
    if (r.error) setError(r.error);
  };

  if (auth.status === "unconfigured") {
    return (
      <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
        <p className="font-semibold text-amber-900">Sign-in isn&apos;t set up</p>
        <p className="mt-1 text-amber-900/80">
          Add <code>NEXT_PUBLIC_INSFORGE_URL</code> and <code>NEXT_PUBLIC_INSFORGE_ANON_KEY</code>{" "}
          to <code>apps/web/.env.local</code>, then restart the dev server.
        </p>
      </div>
    );
  }

  if (auth.status !== "signed-out") {
    return (
      <div className="flex justify-center py-16" aria-busy="true">
        <Loader2 className="size-6 animate-spin text-graphite" aria-label="Loading" />
      </div>
    );
  }

  const otherHref = `${isSignup ? "/login" : "/signup"}${
    params.get("next") ? `?next=${encodeURIComponent(next)}` : ""
  }`;

  if (step === "verify") {
    return (
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Check your email</h1>
        <p className="mt-2 text-[15px] text-graphite">
          We sent a 6-digit code to <span className="font-medium text-ink">{email.trim()}</span>.
          Enter it below, or open the link in the email.
        </p>
        <form onSubmit={submit} noValidate className="mt-8 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="code" className="text-sm font-medium">
              Verification code
            </label>
            <input
              id="code"
              className={cn(field, "text-center font-mono text-xl tracking-[0.5em]")}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              aria-invalid={Boolean(show("code"))}
              aria-describedby={show("code") ? "code-error" : undefined}
            />
            {show("code") ? (
              <p id="code-error" className="text-sm text-red-600">
                {show("code")}
              </p>
            ) : null}
          </div>
          <Messages error={error} notice={notice} />
          <button
            type="submit"
            disabled={busy !== null}
            className={cn(ctaClasses("primary", "lg"), "w-full")}
          >
            {busy === "submit" ? <Loader2 className="size-4 animate-spin" /> : null}
            Verify and continue
          </button>
        </form>
        <div className="mt-6 flex items-center justify-between text-sm">
          <button
            type="button"
            onClick={() => {
              setStep("form");
              setCode("");
              setError(null);
              setNotice(null);
            }}
            className="text-graphite hover:text-ink"
          >
            ← Use a different email
          </button>
          <button
            type="button"
            onClick={() => void resend()}
            disabled={busy !== null}
            className="font-medium text-violet-deep hover:underline disabled:opacity-50"
          >
            {busy === "resend" ? "Sending…" : "Resend code"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-tight">
        {isSignup ? "Create your account" : "Welcome back"}
      </h1>
      <p className="mt-2 text-[15px] text-graphite">
        {isSignup
          ? "Start engaging your customers in minutes."
          : "Log in to your Engage OS dashboard."}
      </p>

      <button
        type="button"
        onClick={() => void google()}
        disabled={busy !== null}
        className={cn(
          ctaClasses("secondary", "lg"),
          "mt-8 w-full bg-white text-ink ring-black/10 hover:bg-black/[0.03]",
        )}
      >
        {busy === "google" ? <Loader2 className="size-4 animate-spin" /> : <GoogleIcon />}
        Continue with Google
      </button>

      <div className="my-6 flex items-center gap-3 text-xs text-graphite">
        <span className="h-px flex-1 bg-black/10" /> or with email
        <span className="h-px flex-1 bg-black/10" />
      </div>

      <form onSubmit={submit} noValidate className="space-y-4">
        {isSignup ? (
          <Field id="name" label="Full name" error={show("name")}>
            <input
              id="name"
              className={field}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              placeholder="Priya Sharma"
              aria-invalid={Boolean(show("name"))}
              aria-describedby={show("name") ? "name-error" : undefined}
            />
          </Field>
        ) : null}

        <Field id="email" label={isSignup ? "Work email" : "Email"} error={show("email")}>
          <input
            id="email"
            type="email"
            inputMode="email"
            className={field}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="you@business.com"
            aria-invalid={Boolean(show("email"))}
            aria-describedby={show("email") ? "email-error" : undefined}
          />
        </Field>

        <Field
          id="password"
          label="Password"
          error={show("password")}
          hint={isSignup ? `At least ${MIN_PASSWORD} characters.` : undefined}
        >
          <div className="relative">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              className={cn(field, "pr-11")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={isSignup ? "new-password" : "current-password"}
              aria-invalid={Boolean(show("password"))}
              aria-describedby={
                show("password") ? "password-error" : isSignup ? "password-hint" : undefined
              }
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-xl text-graphite hover:text-ink focus-visible:outline-2 focus-visible:outline-violet"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>

        <Messages error={error} notice={notice} />

        <button
          type="submit"
          disabled={busy !== null}
          className={cn(ctaClasses("primary", "lg"), "w-full")}
        >
          {busy === "submit" ? <Loader2 className="size-4 animate-spin" /> : null}
          {isSignup ? "Create account" : "Log in"}
        </button>
      </form>

      <p className="mt-8 text-center text-sm text-graphite">
        {isSignup ? "Already have an account? " : "New to Engage OS? "}
        <Link href={otherHref} className="font-medium text-violet-deep hover:underline">
          {isSignup ? "Log in" : "Create an account"}
        </Link>
      </p>
    </div>
  );
}

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error: string | null;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-red-600">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-graphite">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function Messages({ error, notice }: { error: string | null; notice: string | null }) {
  if (error) {
    return (
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
        {error}
      </p>
    );
  }
  if (notice) {
    return (
      <p role="status" className="rounded-lg bg-violet-soft px-3 py-2 text-sm text-violet-deep">
        {notice}
      </p>
    );
  }
  return null;
}
