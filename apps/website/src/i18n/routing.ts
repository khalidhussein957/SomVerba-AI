import { defineRouting } from "next-intl/routing";
export const routing = defineRouting({
  locales: ["en", "so"],
  defaultLocale: "en",
  localePrefix: "always",
  localeDetection: false,
  localeCookie: { name: "SOMVERBA_LOCALE", sameSite: "lax", maxAge: 31536000 },
});
