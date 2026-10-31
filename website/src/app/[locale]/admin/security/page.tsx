import {useUiText} from "@/i18n/use-ui-text";
import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function AdminSecurityPage() {
  const ui = useUiText();

  return (
    <PlaceholderPage
      eyebrow="Admin"
      title={ui("Security")}
      description={ui("Admin allowlist, extension token audit, sign-in anomalies, and secret rotation.")}
    />
  );
}
