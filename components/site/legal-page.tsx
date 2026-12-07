import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Container, Logo } from "./primitives";
import { Footer } from "./footer";

export function LegalPage({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <header className="dark border-b border-white/10 bg-ink text-paper">
        <Container className="flex h-16 items-center justify-between">
          <Link href="/" aria-label="Engage OS home" className="rounded-md focus-visible:outline-2 focus-visible:outline-violet">
            <Logo />
          </Link>
          <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-paper/60 hover:text-paper">
            <ArrowLeft className="size-4" aria-hidden /> Back to home
          </Link>
        </Container>
      </header>
      <main id="main" className="bg-paper py-20 sm:py-28">
        <Container className="max-w-3xl">
          <h1 className="type-title text-4xl sm:text-5xl">{title}</h1>
          <div className="mt-8 space-y-5 text-[17px] leading-relaxed text-graphite [&_h2]:mt-10 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-ink">
            {children}
          </div>
        </Container>
      </main>
      <Footer />
    </>
  );
}
