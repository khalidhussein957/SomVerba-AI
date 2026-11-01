import {useUiText} from "@/i18n/use-ui-text";
import { LandingHero } from "@/components/landing/hero";
import { LandingApproach, LandingPricing } from "@/components/landing/sections";
import { LandingFaq } from "@/components/landing/faq";
import {
  LandingHeader,
  LandingFooter,
} from "@/components/landing/landing-chrome";
import "./landing.css";
import "./product-demos.css";
import "./product-story.css";
import {
  LandingWorkspace,
  LandingGettingStarted,
  LandingToolDetails,
  LandingUseCases,
  LandingClosing,
} from "@/components/landing/product-story";
export default function HomePage() {
  const ui = useUiText();

  return (
    <div className="sv-landing">
      <a href="#main-content" className="sv-skip">
        {ui("Skip to content")}</a>
      <LandingHeader />
      <main id="main-content">
        <LandingHero />
        <LandingWorkspace />
        <LandingGettingStarted />
        <LandingApproach />
        <LandingToolDetails />
        <LandingUseCases />
        <LandingPricing />
        <LandingFaq />
        <LandingClosing />
      </main>
      <LandingFooter />
    </div>
  );
}
