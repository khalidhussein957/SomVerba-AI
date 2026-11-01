import { getMessages } from "next-intl/server";
import { translate } from "./text";
import { getLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { localePath, type Locale } from "./paths";
export async function localizedRedirect(path: string): Promise<never> {
  redirect(localePath(path, (await getLocale()) as Locale));
}
export async function getUiText() {
  const messages = await getMessages();
  return (text: string) =>
    translate((messages.UI ?? {}) as Record<string, unknown>, text);
}
