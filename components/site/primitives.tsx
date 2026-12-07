import * as React from "react";
import { cn } from "@/lib/utils";
import { Reveal } from "./motion";

export function Container({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("mx-auto w-full max-w-[1200px] px-5 sm:px-8", className)}>
      {children}
    </div>
  );
}

export function Section({
  id,
  tone = "paper",
  className,
  children,
  labelledBy,
}: {
  id?: string;
  /** Background: off-white paper (default) or pure white, alternated for rhythm. */
  tone?: "paper" | "white";
  className?: string;
  children: React.ReactNode;
  labelledBy?: string;
}) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={cn(
        "relative py-24 sm:py-32",
        tone === "white" ? "bg-white text-ink" : "bg-paper text-ink",
        className,
      )}
    >
      {children}
    </section>
  );
}

/**
 * Section header: title on the left, supporting copy on the right at large
 * sizes. Stacks on mobile.
 */
export function SectionHeader({
  id,
  title,
  description,
  aside,
  className,
}: {
  id: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  aside?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-16",
        className,
      )}
    >
      <Reveal>
        <h2
          id={id}
          className="type-title text-balance text-[2.5rem] sm:text-5xl lg:text-[3.5rem]"
        >
          {title}
        </h2>
      </Reveal>
      {(description || aside) && (
        <Reveal delay={0.1} className="max-w-md space-y-5 text-[17px] leading-relaxed text-muted-foreground lg:pb-2">
          {description && <p className="text-pretty">{description}</p>}
          {aside}
        </Reveal>
      )}
    </div>
  );
}

/** Marks illustrative data so nobody mistakes it for real results. */
export function DemoTag({
  children = "Demo data",
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-dashed border-current/25 px-2 py-0.5 text-[11px] font-medium text-current/60",
        className,
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-violet" />
      {children}
    </span>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <svg
        viewBox="0 0 24 24"
        aria-hidden
        className="size-6"
        fill="none"
      >
        <rect width="24" height="24" rx="7" fill="currentColor" />
        <circle cx="12" cy="12" r="5.25" stroke="#7B61FF" strokeWidth="2.5" />
        <circle cx="17.25" cy="12" r="2" fill="#7B61FF" />
      </svg>
      <span className="text-[17px]">
        Engage<span className="text-current/45"> OS</span>
      </span>
    </span>
  );
}

/** Browser-style chrome for product previews. */
export function WindowFrame({
  title,
  className,
  children,
  right,
}: {
  title?: string;
  className?: string;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-2xl border border-border bg-card shadow-[0_40px_80px_-40px_rgb(0_0_0/0.5)]",
        className,
      )}
    >
      <div className="flex h-10 items-center gap-3 border-b border-border px-4">
        <div className="flex gap-1.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-current/15" />
          <span className="size-2.5 rounded-full bg-current/15" />
          <span className="size-2.5 rounded-full bg-current/15" />
        </div>
        {title && (
          <span className="truncate text-xs text-muted-foreground">{title}</span>
        )}
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </div>
  );
}
