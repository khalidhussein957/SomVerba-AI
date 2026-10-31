import { getRequestConfig } from "next-intl/server";
import { headers } from "next/headers";
import { isLocale } from "./paths";
import somali from "./so.json";
import { messageKey } from "./text";
export default getRequestConfig(async () => {
  const requested = (await headers()).get("x-somverba-locale") ?? "en";
  const locale = isLocale(requested) ? requested : "en";
  return {
    locale,
    timeZone: "Africa/Mogadishu",
    messages: {
      UI:
        locale === "so"
          ? Object.fromEntries(
              Object.entries(somali).map(([key, value]) => [
                messageKey(key),
                value,
              ]),
            )
          : {},
    },
  };
});
