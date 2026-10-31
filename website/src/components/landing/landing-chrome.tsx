import {useUiText} from "@/i18n/use-ui-text";
import {LanguageSwitcher} from '@/i18n/language-switcher';
import Image from "next/image";
import {Link as Link} from "@/i18n/navigation";
import { ArrowUpRight } from "lucide-react";
export function LandingHeader() {
  const ui = useUiText();

  return (
    <header className="sv-header">
      <Link href="/" className="sv-brand" aria-label={ui("SomVerba AI home")}>
        <Image src="/logo.png" alt="" width={36} height={36} priority />
        <span>
          {ui("SomVerba")}<span className="sv-brand-ai">{ui(" AI")}</span>
        </span>
      </Link>
      <nav aria-label={ui("Main navigation")}>
        <LanguageSwitcher />
        <Link href="#writing-tools" className="sv-header-features">
          {ui("Features")}</Link>
        <Link href="#how-it-works" className="sv-header-how">
          {ui("How it works")}</Link>
        <Link href="#pricing">{ui("Pricing")}</Link>
        <Link href="/auth/sign-in" className="sv-login">
          {ui("Sign in ")}<ArrowUpRight size={14} aria-hidden />
        </Link>
      </nav>
    </header>
  );
}
export function LandingFooter() {
  const ui = useUiText();

  return (
    <footer className="sv-footer">
      <div>
        <Link className="sv-footer-brand" href="/">
          {ui("SomVerba AI")}</Link>
        <p>{ui("Support for the work that’s yours.")}</p>
      </div>
      <nav aria-label={ui("Footer navigation")}>
        <Link href="/about">{ui("About")}</Link>
        <Link href="/contact">{ui("Contact")}</Link>
        <Link href="/extension">{ui("Extension")}</Link>
        <Link href="/privacy">{ui("Privacy")}</Link>
        <Link href="/terms">{ui("Terms")}</Link>
      </nav>
      <p className="sv-copyright">© {new Date().getFullYear()}{ui(" SomVerba AI")}</p>
    </footer>
  );
}
