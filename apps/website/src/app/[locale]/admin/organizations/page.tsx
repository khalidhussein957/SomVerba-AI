import {useUiText} from "@/i18n/use-ui-text";
import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function AdminOrganizationsPage() {
  const ui = useUiText();

  return (
    <PlaceholderPage
      eyebrow="Admin"
      title={ui("Organizations")}
      description={ui("Manage teams, seats, and cross-user workspaces. Bulk billing and shared research libraries land here.")}
    />
  );
}
