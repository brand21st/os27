import type { ReactNode } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { Logo } from "@/components/site/primitives";

const POINTS = [
  "QR campaigns, rewards and loyalty in one place",
  "See every visit, scan and redemption as it happens",
  "Run festivals, shops and branches from one account",
];

/** Two-column frame for the business login and signup pages; the brand panel hides on mobile. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh bg-paper text-ink lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex flex-col px-6 py-8 sm:px-10">
        <Link
          href="/"
          aria-label="Engage OS home"
          className="w-fit rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet"
        >
          <Logo />
        </Link>
        <main className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm">{children}</div>
        </main>
        <p className="text-xs text-graphite">
          By continuing you agree to the{" "}
          <Link href="/terms" className="underline underline-offset-2 hover:text-ink">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">
            Privacy Policy
          </Link>
          .
        </p>
      </div>

      <aside className="relative hidden overflow-hidden bg-ink p-12 text-paper lg:flex lg:flex-col lg:justify-end">
        <div
          aria-hidden
          className="absolute -top-40 -right-40 size-[34rem] rounded-full bg-violet/35 blur-3xl"
        />
        <div
          aria-hidden
          className="absolute bottom-24 -left-24 size-72 rounded-full bg-violet-deep/25 blur-3xl"
        />
        <div className="relative max-w-md">
          <p className="text-sm font-medium tracking-wide text-violet-soft/80 uppercase">
            Engage OS
          </p>
          <h2 className="mt-3 text-4xl leading-[1.1] font-semibold tracking-tight">
            Turn every customer interaction into growth.
          </h2>
          <ul className="mt-8 space-y-3 text-[15px] text-paper/80">
            {POINTS.map((p) => (
              <li key={p} className="flex gap-3">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-violet">
                  <Check className="size-3.5 text-white" strokeWidth={3} />
                </span>
                {p}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
