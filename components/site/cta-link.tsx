"use client";

import * as React from "react";
import type { WaitlistIntent } from "@/lib/site";
import { ctaClasses, type CtaSize, type CtaVariant } from "@/lib/cta";
import { cn } from "@/lib/utils";

export const WAITLIST_EVENT = "engage:waitlist-intent";

export function selectWaitlistIntent(intent: WaitlistIntent) {
  window.dispatchEvent(
    new CustomEvent<WaitlistIntent>(WAITLIST_EVENT, { detail: intent }),
  );
}

/**
 * Any call to action that should land on the waitlist form.
 * Scrolls to #waitlist and preselects the matching request type.
 */
export function WaitlistLink({
  intent = "early-access",
  variant = "primary",
  size = "md",
  className,
  children,
  onNavigate,
}: {
  intent?: WaitlistIntent;
  variant?: CtaVariant;
  size?: CtaSize;
  className?: string;
  children: React.ReactNode;
  onNavigate?: () => void;
}) {
  return (
    <a
      href="#waitlist"
      className={cn(ctaClasses(variant, size), className)}
      onClick={() => {
        selectWaitlistIntent(intent);
        onNavigate?.();
      }}
    >
      {children}
    </a>
  );
}
