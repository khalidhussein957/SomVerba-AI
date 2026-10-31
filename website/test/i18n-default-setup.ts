import { vi } from "vitest";
vi.mock("next-intl", async (original) => ({
  ...(await original<typeof import("next-intl")>()),
  useLocale: () => "en",
}));
vi.mock("next-intl/server", () => ({
  getMessages: async () => ({}),
  getLocale: async () => "en",
}));
// Existing component suites exercise business behavior in English. Locale and
// real-provider behavior are covered separately in i18n.test.ts and the browser review.
vi.mock("@/i18n/use-ui-text", () => ({
  useUiText: () => (text: string) => text,
}));
vi.mock("@/i18n/navigation", async () => {
  const link = await import("next/link");
  const nav = await import("next/navigation");
  return {
    Link: link.default,
    useRouter: () => nav.useRouter(),
    usePathname: () => nav.usePathname(),
  };
});
