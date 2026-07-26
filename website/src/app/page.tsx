import { LandingExtension } from "@/components/landing/extension";
import { LandingFaq } from "@/components/landing/faq";
import { LandingHero } from "@/components/landing/hero";
import {
  LandingApproach,
  LandingCapabilities,
  LandingCta,
  LandingFeatures,
  LandingPricing,
  LandingResearch,
} from "@/components/landing/sections";
import { MarketingHeader } from "@/components/marketing/marketing-header";
import { Footer } from "@/components/ui/footer-section";

export default function HomePage() {
  return (
    <>
      <MarketingHeader />
      <main>
        <LandingHero />
        <LandingCapabilities />
        <LandingApproach />
        <LandingFeatures />
        <LandingResearch />
        <LandingExtension />
        <LandingPricing />
        <LandingFaq />
        <LandingCta />
      </main>
      <Footer />
    </>
  );
}
