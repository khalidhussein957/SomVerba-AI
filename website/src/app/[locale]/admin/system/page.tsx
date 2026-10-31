import {useUiText} from "@/i18n/use-ui-text";
import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function AdminSystemPage() {
  const ui = useUiText();

  return (
    <PlaceholderPage
      eyebrow="Admin"
      title={ui("System health")}
      description={ui("PostgreSQL services, rate limits, scheduled maintenance, background jobs, and version pinning.")}
    />
  );
}
