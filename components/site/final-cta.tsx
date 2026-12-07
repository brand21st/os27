import { Container } from "./primitives";
import { WaitlistLink } from "./cta-link";
import { WaitlistForm } from "./waitlist-form";

export function FinalCta() {
  return (
    <section
      id="waitlist"
      aria-labelledby="cta-title"
      className="relative overflow-hidden border-t border-rule bg-white py-24 text-ink sm:py-32"
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_60%_at_20%_30%,rgb(123_97_255/0.12),transparent_70%)]" />
      <div aria-hidden className="dot-grid-light pointer-events-none absolute inset-0 [mask-image:radial-gradient(60%_60%_at_30%_40%,black,transparent)]" />
      {/* deep-link targets that preselect the form's request type */}
      <span id="book-demo" aria-hidden className="absolute top-0" />
      <span id="contact" aria-hidden className="absolute top-0" />
      <Container className="relative">
        <div className="grid gap-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center lg:gap-16">
          <div>
            <h2 id="cta-title" className="type-display text-balance text-5xl sm:text-6xl lg:text-7xl">
              Every customer interaction is an opportunity.
            </h2>
            <p className="mt-7 max-w-lg text-pretty text-lg leading-relaxed text-graphite">
              Start building smarter campaigns, stronger customer relationships,
              and sustainable business growth.
            </p>
            <div className="mt-10 flex flex-wrap gap-3">
              <WaitlistLink size="lg">Get early access</WaitlistLink>
              <WaitlistLink intent="demo" variant="secondary" size="lg">
                Book a demo
              </WaitlistLink>
            </div>
          </div>
          <WaitlistForm />
        </div>
      </Container>
    </section>
  );
}
