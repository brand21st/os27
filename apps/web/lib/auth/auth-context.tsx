"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { clearStoredSession, endSession, startSession } from "@/lib/dashboard/api";
import { getInsforge, insforgeConfigured } from "@/lib/insforge";

export interface SignedInUser {
  id: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
}

type Status = "loading" | "signed-in" | "signed-out" | "unconfigured";

interface AuthValue {
  status: Status;
  user: SignedInUser | null;
  signIn(email: string, password: string): Promise<{ error?: string; verify?: boolean }>;
  signUp(
    name: string,
    email: string,
    password: string,
    redirectTo?: string,
  ): Promise<{ error?: string; verify?: boolean }>;
  verifyEmail(email: string, code: string): Promise<{ error?: string }>;
  resendVerification(email: string, redirectTo?: string): Promise<{ error?: string }>;
  signInWithGoogle(next: string): Promise<{ error?: string }>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

interface SdkUser {
  id: string;
  email: string;
  emailVerified?: boolean;
  profile?: { name?: string | null } | null;
}

const toUser = (u: SdkUser): SignedInUser => ({
  id: u.id,
  email: u.email,
  name: u.profile?.name ?? null,
  emailVerified: Boolean(u.emailVerified),
});

const message = (e: { message?: string } | null | undefined, fallback: string) =>
  e?.message || fallback;

/** InsForge refuses password sign-in until the address is verified (403, "...verif..."). */
const needsVerification = (e: { message?: string; statusCode?: number; error?: string } | null) =>
  Boolean(e) && (e!.statusCode === 403 || /verif/i.test(`${e!.error ?? ""} ${e!.message ?? ""}`));

/**
 * InsForge sign-in for the whole web app. The SDK keeps the access token in memory and
 * restores the session from its httpOnly refresh cookie on load (`getCurrentUser`).
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>(insforgeConfigured ? "loading" : "unconfigured");
  const [user, setUser] = useState<SignedInUser | null>(null);
  const qc = useQueryClient();

  const load = useCallback(async () => {
    if (!insforgeConfigured) return;
    const { data } = await getInsforge().auth.getCurrentUser();
    const u = data?.user as SdkUser | null | undefined;
    setUser(u ? toUser(u) : null);
    setStatus(u ? "signed-in" : "signed-out");
    // Record this device's sign-in with the API (no-op if it already has a live session).
    if (u) void startSession();
  }, []);

  useEffect(() => {
    if (!insforgeConfigured) return;
    // Restore the session after mount; deferred so the effect itself doesn't set state.
    queueMicrotask(() => void load());
    const off = getInsforge().auth.onAuthStateChange((event) => {
      if (event === "signedOut") {
        clearStoredSession();
        setUser(null);
        setStatus("signed-out");
        qc.removeQueries();
      } else if (event === "signedIn") {
        void load();
      }
    });
    return off;
  }, [load, qc]);

  const value = useMemo<AuthValue>(
    () => ({
      status,
      user,
      async signIn(email, password) {
        const { data, error } = await getInsforge().auth.signInWithPassword({ email, password });
        if (error && needsVerification(error)) return { verify: true };
        if (error || !data) return { error: message(error, "Couldn't sign you in.") };
        setUser(toUser(data.user as SdkUser));
        setStatus("signed-in");
        qc.removeQueries();
        void startSession();
        return {};
      },
      async signUp(name, email, password, redirectTo) {
        const { data, error } = await getInsforge().auth.signUp({
          name,
          email,
          password,
          ...(redirectTo ? { redirectTo } : {}),
        });
        if (error || !data) return { error: message(error, "Couldn't create your account.") };
        if (data.requireEmailVerification || !data.accessToken) return { verify: true };
        await load();
        return {};
      },
      async verifyEmail(email, code) {
        const { data, error } = await getInsforge().auth.verifyEmail({ email, otp: code });
        if (error || !data) return { error: message(error, "That code didn't work.") };
        await load();
        return {};
      },
      async resendVerification(email, redirectTo) {
        const { error } = await getInsforge().auth.resendVerificationEmail({
          email,
          ...(redirectTo ? { redirectTo } : {}),
        });
        return error ? { error: message(error, "Couldn't send a new code.") } : {};
      },
      async signInWithGoogle(next) {
        // InsForge allows only exact redirect URLs, so Google always returns to /login and
        // the login page forwards to `next` (see takeOAuthNext).
        sessionStorage.setItem(OAUTH_NEXT_KEY, safeNext(next));
        const { error } = await getInsforge().auth.signInWithOAuth("google", {
          redirectTo: authReturnUrl(),
          additionalParams: { prompt: "select_account" },
        });
        return error ? { error: message(error, "Google sign-in isn't available.") } : {};
      },
      async signOut() {
        // End the session on the API first, while the access token is still valid.
        await endSession();
        await getInsforge().auth.signOut();
        setUser(null);
        setStatus("signed-out");
        qc.removeQueries();
      },
    }),
    [status, user, load, qc],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

const OAUTH_NEXT_KEY = "engage:oauth-next";

/**
 * The one URL InsForge sends people back to after Google sign-in or an email link. It must be
 * listed exactly in InsForge's allowed redirect URLs (auth.allowed_redirect_urls).
 */
export function authReturnUrl(): string {
  return `${window.location.origin}/login`;
}

/** Where to go after a Google sign-in that started on another page; read once, then cleared. */
export function takeOAuthNext(): string | null {
  if (typeof window === "undefined") return null;
  const next = sessionStorage.getItem(OAUTH_NEXT_KEY);
  sessionStorage.removeItem(OAUTH_NEXT_KEY);
  return next ? safeNext(next) : null;
}

/** Only allow same-site relative paths as post-sign-in destinations. */
export function safeNext(next: string | null | undefined, fallback = "/me"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) {
    return fallback;
  }
  return next;
}
