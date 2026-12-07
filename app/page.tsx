import { Nav } from "@/components/site/nav";
import { Hero } from "@/components/site/hero";
import { Problem } from "@/components/site/problem";
import { HowItWorks } from "@/components/site/how-it-works";
import { Features } from "@/components/site/features";
import { AiIntelligence } from "@/components/site/ai-intelligence";
import { OfflineOnline } from "@/components/site/offline-online";
import { Campaigns } from "@/components/site/campaigns";
import { Festival } from "@/components/site/festival";
import { Dashboard } from "@/components/site/dashboard";
import { Solutions } from "@/components/site/solutions";
import { Integrations } from "@/components/site/integrations";
import { Pricing } from "@/components/site/pricing";
import { Faq } from "@/components/site/faq";
import { FinalCta } from "@/components/site/final-cta";
import { Footer } from "@/components/site/footer";

export default function Home() {
  return (
    <>
      <Nav />
      <main id="main">
        <Hero />
        <Problem />
        <HowItWorks />
        <Features />
        <AiIntelligence />
        <OfflineOnline />
        <Campaigns />
        <Festival />
        <Dashboard />
        <Solutions />
        <Integrations />
        <Pricing />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
