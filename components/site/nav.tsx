"use client";

import * as React from "react";
import { Menu, X } from "lucide-react";
import { navLinks } from "@/lib/site";
import { cn } from "@/lib/utils";
import { Logo } from "./primitives";
import { WaitlistLink } from "./cta-link";
import { ctaClasses } from "@/lib/cta";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function Nav() {
  const [scrolled, setScrolled] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [signInOpen, setSignInOpen] = React.useState(false);

  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  React.useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const close = () => mq.matches && setOpen(false);
    mq.addEventListener("change", close);
    return () => mq.removeEventListener("change", close);
  }, []);

  return (
    <header
      className={cn(
        "dark fixed inset-x-0 top-0 z-50 bg-transparent transition-colors duration-300",
        (scrolled || open) && "bg-ink/90 backdrop-blur-xl supports-[backdrop-filter]:bg-ink/80",
      )}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-paper focus:px-3 focus:py-2 focus:text-ink"
      >
        Skip to content
      </a>
      <div
        className={cn(
          "border-b transition-colors duration-300",
          scrolled || open ? "border-white/10" : "border-transparent",
        )}
      >
        <nav
          aria-label="Main"
          className="mx-auto flex h-16 w-full max-w-[1200px] items-center gap-6 px-5 sm:px-8"
        >
          <a href="#top" aria-label="Engage OS home" className="rounded-md text-paper focus-visible:outline-2 focus-visible:outline-violet">
            <Logo />
          </a>

          <ul className="hidden items-center gap-1 lg:flex">
            {navLinks.map((l) => (
              <li key={l.href}>
                <a
                  href={l.href}
                  className="rounded-full px-3 py-2 text-[13.5px] text-paper/65 transition-colors hover:text-paper focus-visible:outline-2 focus-visible:outline-violet"
                >
                  {l.label}
                </a>
              </li>
            ))}
          </ul>

          <div className="ml-auto hidden items-center gap-2 lg:flex">
            <button
              type="button"
              onClick={() => setSignInOpen(true)}
              className={cn(ctaClasses("ghost", "sm"), "text-paper/80 hover:text-paper")}
            >
              Sign in
            </button>
            <WaitlistLink size="sm">Get started</WaitlistLink>
          </div>

          <button
            type="button"
            className="ml-auto inline-flex size-10 items-center justify-center rounded-full text-paper hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-violet lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </nav>
      </div>

      {/* Mobile menu */}
      <div
        id="mobile-menu"
        hidden={!open}
        className="h-[calc(100dvh-4rem)] overflow-y-auto bg-ink px-5 pb-10 pt-4 sm:px-8 lg:hidden"
      >
        <ul className="divide-y divide-white/10 border-y border-white/10">
          {navLinks.map((l) => (
            <li key={l.href}>
              <a
                href={l.href}
                onClick={() => setOpen(false)}
                className="flex items-center justify-between py-4 text-2xl font-medium tracking-tight text-paper"
              >
                {l.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="mt-8 grid gap-3">
          <WaitlistLink size="lg" onNavigate={() => setOpen(false)}>
            Get started
          </WaitlistLink>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setSignInOpen(true);
            }}
            className={cn(ctaClasses("secondary", "lg"), "text-paper")}
          >
            Sign in
          </button>
        </div>
      </div>

      <Dialog open={signInOpen} onOpenChange={setSignInOpen}>
        <DialogContent className="dark border-white/10 bg-[#0d0d10] text-paper sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl tracking-tight">
              Sign-in opens at launch
            </DialogTitle>
            <DialogDescription className="text-paper/60">
              Engage OS is in private early access. Accounts are created for
              waitlist members as we open the platform, and you&apos;ll get a
              sign-in link by email.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-2 flex flex-wrap gap-2">
            <WaitlistLink onNavigate={() => setSignInOpen(false)}>
              Join the waitlist
            </WaitlistLink>
            <button
              type="button"
              onClick={() => setSignInOpen(false)}
              className={cn(ctaClasses("ghost"), "text-paper/70")}
            >
              Close
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </header>
  );
}
