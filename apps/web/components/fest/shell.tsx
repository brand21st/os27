"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CircleUserRound, Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth/auth-context";
import { cn } from "@/lib/utils";

/** The phone-width frame every visitor screen uses. */
export function FestShell({
  children,
  title = "Festival passport",
  wide = false,
}: {
  children: ReactNode;
  title?: string;
  wide?: boolean;
}) {
  const { status, user } = useAuth();
  const pathname = usePathname();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 bg-forest text-mist">
        <div
          className={cn(
            "mx-auto flex h-12 items-center justify-between gap-3 px-4",
            wide ? "max-w-5xl" : "max-w-md",
          )}
        >
          <span className="truncate font-display text-[15px] font-bold tracking-tight">
            {title}
          </span>
          {status === "signed-in" ? (
            <Link
              href="/me"
              className="flex items-center gap-1.5 rounded-full px-2 py-1 text-sm text-mist/85 outline-none hover:text-mist focus-visible:ring-2 focus-visible:ring-turmeric"
            >
              <CircleUserRound className="size-4" />
              <span className="max-w-[9rem] truncate">{user?.name ?? "My rewards"}</span>
            </Link>
          ) : status === "signed-out" && pathname !== "/sign-in" ? (
            <Link
              href={`/sign-in?next=${encodeURIComponent(pathname)}`}
              className="rounded-full px-2 py-1 text-sm font-medium text-turmeric outline-none hover:underline focus-visible:ring-2 focus-visible:ring-turmeric"
            >
              Sign in
            </Link>
          ) : null}
        </div>
      </header>
      <main
        className={cn("mx-auto w-full flex-1 px-4 pt-5 pb-16", wide ? "max-w-5xl" : "max-w-md")}
      >
        {children}
      </main>
    </div>
  );
}

export function FestLoading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-24 text-moss">
      <Loader2 className="size-5 animate-spin" />
      <span className="text-sm">{label}…</span>
    </div>
  );
}

/** A calm full-width message for errors and empty states. */
export function FestNotice({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mt-10 rounded-2xl bg-white px-5 py-8 text-center shadow-[0_1px_0_var(--color-lichen)]">
      <h1 className="font-display text-xl font-bold text-forest">{title}</h1>
      {children ? <div className="mt-2 text-sm text-forest-ink/70">{children}</div> : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function FestButton({
  className,
  variant = "primary",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "quiet" }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold outline-none transition-colors focus-visible:ring-3 focus-visible:ring-turmeric/60 disabled:pointer-events-none disabled:opacity-50",
        variant === "primary"
          ? "bg-forest text-mist hover:bg-forest-ink"
          : "bg-transparent text-forest underline-offset-4 hover:underline",
        className,
      )}
    />
  );
}

export function FestLinkButton({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-forest px-5 text-[15px] font-semibold text-mist outline-none hover:bg-forest-ink focus-visible:ring-3 focus-visible:ring-turmeric/60",
        className,
      )}
    >
      {children}
    </Link>
  );
}
