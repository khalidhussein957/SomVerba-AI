import {useUiText} from "@/i18n/use-ui-text";
import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function AdminSettingsPage() {
  const ui = useUiText();

  return (
    <PlaceholderPage
      eyebrow="Admin"
      title={ui("Platform settings")}
      description={ui("Branding, default prompts, OAuth providers, and outgoing email templates.")}
    />
  );
}
