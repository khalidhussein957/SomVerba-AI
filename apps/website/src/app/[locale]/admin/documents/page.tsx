import {useUiText} from "@/i18n/use-ui-text";
import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function AdminDocumentsPage() {
  const ui = useUiText();

  return (
    <PlaceholderPage
      eyebrow="Admin"
      title={ui("Documents")}
      description={ui("Search across every user's documents, retention policies, and abuse review tools.")}
    />
  );
}
