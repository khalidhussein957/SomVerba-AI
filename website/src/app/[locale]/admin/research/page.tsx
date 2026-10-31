import {useUiText} from "@/i18n/use-ui-text";
import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function AdminResearchPage() {
  const ui = useUiText();

  return (
    <PlaceholderPage
      eyebrow="Admin"
      title={ui("Research library")}
      description={ui("Manage shared research sources, embeddings, and moderation of retrieved passages.")}
    />
  );
}
