import Link from "next/link";
import { Container, Logo } from "./primitives";
import { socialLinks } from "@/lib/site";

const columns = [
  {
    title: "Product",
    links: [
      { label: "Platform", href: "/#platform" },
      { label: "Features", href: "/#features" },
      { label: "AI Intelligence", href: "/#ai" },
      { label: "Social campaigns", href: "/#social" },
      { label: "Conversion (CRO)", href: "/#cro" },
      { label: "Growth engine", href: "/#growth" },
      { label: "Dashboard", href: "/#dashboard" },
      { label: "Pricing", href: "/#pricing" },
    ],
  },
  {
    title: "Solutions",
    links: [
      { label: "Small businesses", href: "/#solutions" },
      { label: "Retail & e-commerce", href: "/#solutions" },
      { label: "Events & festivals", href: "/#solutions" },
      { label: "Agencies", href: "/#solutions" },
      { label: "Enterprises", href: "/#solutions" },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Campaign templates", href: "/#campaigns" },
      { label: "Treasure hunt demo", href: "/#campaigns" },
      { label: "Integrations", href: "/#integrations" },
      { label: "FAQ", href: "/#resources" },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "Contact", href: "/#contact" },
      { label: "Book a demo", href: "/#book-demo" },
      { label: "Privacy Policy", href: "/privacy" },
      { label: "Terms of Service", href: "/terms" },
    ],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-rule bg-white text-ink">
      <Container className="py-16">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)]">
          <div>
            <Logo />
            <p className="mt-5 text-2xl font-semibold tracking-tight text-ink">
              Engage. Understand. Grow.
            </p>
            <ul className="mt-6 flex flex-wrap gap-2" aria-label="Social media">
              {socialLinks.map((s) => (
                <li key={s.label}>
                  <a
                    href={s.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex rounded-full border border-rule px-3 py-1.5 text-xs text-ink/80 transition-colors hover:border-ink/25 hover:text-ink focus-visible:outline-2 focus-visible:outline-violet"
                  >
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-4">
            {columns.map((c) => (
              <div key={c.title}>
                <p className="text-sm font-medium">{c.title}</p>
                <ul className="mt-4 space-y-2.5">
                  {c.links.map((l) => (
                    <li key={l.label}>
                      <Link
                        href={l.href}
                        className="text-sm text-graphite transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-violet"
                      >
                        {l.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="mt-16 flex flex-col gap-3 border-t border-rule pt-8 text-xs text-ink/45 sm:flex-row sm:justify-between">
          <p>© 2026 Engage OS. All rights reserved.</p>
          <p>Product previews on this site use demo data.</p>
        </div>
      </Container>
    </footer>
  );
}
