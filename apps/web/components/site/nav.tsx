"use client";

import * as React from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { navLinks } from "@/lib/site";
import { cn } from "@/lib/utils";
import { Logo } from "./primitives";
import { ctaClasses } from "@/lib/cta";

export function Nav() {
  const [scrolled, setScrolled] = React.useState(false);
  const [open, setOpen] = React.useState(false);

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
        "fixed inset-x-0 top-0 z-50 bg-transparent text-ink transition-colors duration-300",
        (scrolled || open) && "bg-white/90 backdrop-blur-xl supports-[backdrop-filter]:bg-white/75",
      )}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-paper"
      >
        Skip to content
      </a>
      <div
        className={cn(
          "border-b transition-colors duration-300",
          scrolled || open ? "border-rule" : "border-transparent",
        )}
      >
        <nav
          aria-label="Main"
          className="mx-auto flex h-16 w-full max-w-[1200px] items-center gap-6 px-5 sm:px-8"
        >
          <a href="#top" aria-label="Engage OS home" className="rounded-md text-ink focus-visible:outline-2 focus-visible:outline-violet">
            <Logo />
          </a>

          <ul className="hidden items-center gap-1 lg:flex">
            {navLinks.map((l) => (
              <li key={l.href}>
                <a
                  href={l.href}
                  className="rounded-full px-3 py-2 text-[13.5px] text-ink/60 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-violet"
                >
                  {l.label}
                </a>
              </li>
            ))}
          </ul>

          <div className="ml-auto hidden items-center gap-2 lg:flex">
            <Link
              href="/login"
              className={cn(ctaClasses("ghost", "sm"), "text-ink/75 hover:text-ink")}
            >
              Log in
            </Link>
            <Link href="/signup" className={ctaClasses("primary", "sm")}>
              Get started
            </Link>
          </div>

          <button
            type="button"
            className="ml-auto inline-flex size-10 items-center justify-center rounded-full text-ink hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-violet lg:hidden"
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
        className="h-[calc(100dvh-4rem)] overflow-y-auto bg-white px-5 pb-10 pt-4 sm:px-8 lg:hidden"
      >
        <ul className="divide-y divide-rule border-y border-rule">
          {navLinks.map((l) => (
            <li key={l.href}>
              <a
                href={l.href}
                onClick={() => setOpen(false)}
                className="flex items-center justify-between py-4 text-2xl font-medium tracking-tight text-ink"
              >
                {l.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="mt-8 grid gap-3">
          <Link
            href="/signup"
            onClick={() => setOpen(false)}
            className={ctaClasses("primary", "lg")}
          >
            Get started
          </Link>
          <Link
            href="/login"
            onClick={() => setOpen(false)}
            className={ctaClasses("secondary", "lg")}
          >
            Log in
          </Link>
        </div>
      </div>

    </header>
  );
}
