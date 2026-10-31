import { useMessages } from "next-intl";
import { translate } from "./text";
export function useUiText() {
  const messages = useMessages();
  return (text: string) =>
    translate((messages.UI ?? {}) as Record<string, unknown>, text);
}
