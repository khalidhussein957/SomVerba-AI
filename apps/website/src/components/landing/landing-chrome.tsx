import {useUiText} from "@/i18n/use-ui-text";
import {MarketingHeader} from "@/components/marketing/marketing-header";
import {Link as Link} from "@/i18n/navigation";
export function LandingHeader() {
  return <MarketingHeader />;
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
