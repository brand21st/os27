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
import { SocialCampaigns } from "@/components/site/social-campaigns";
import { Cro } from "@/components/site/cro";
import { Growth } from "@/components/site/growth";

export default function Home() {
  return (
    <>
      <Nav />
      <main id="main">
        <Hero />
        <Problem />
        <HowItWorks />
        <Features />
        <SocialCampaigns />
        <Cro />
        <AiIntelligence />
        <OfflineOnline />
        <Campaigns />
        <Festival />
        <Dashboard />
        <Growth />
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
