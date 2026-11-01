import {useUiText} from "@/i18n/use-ui-text";
import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function AnalyticsPage() {
  const ui = useUiText();

  return (
    <PlaceholderPage
      eyebrow="Analytics"
      title={ui("Writing analytics")}
      description={ui("Track your streak, words per session, most-used AI intents, and improvement over time.")}
    />
  );
}
