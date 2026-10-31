// @vitest-environment jsdom
import { createElement, type ComponentProps, type ComponentType, type PropsWithChildren } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
vi.unmock("next-intl");
vi.unmock("@/i18n/use-ui-text");
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/auth/sign-in",
}));
vi.mock("@/lib/postgres/session", () => ({
  useAppAuth: () => ({ signIn: vi.fn(), signOut: vi.fn() }),
}));
import { NextIntlClientProvider } from "next-intl";
import { useUiText } from "./use-ui-text";
import { localePath, stripLocale } from "./paths";
import { messageKey, translate } from "./text";
import so from "./so.json";
// createElement supplies children through its third argument.
const LocaleProvider = NextIntlClientProvider as ComponentType<PropsWithChildren<Omit<ComponentProps<typeof NextIntlClientProvider>, "children">>>;
import proxy from "../proxy";
import { NextRequest } from "next/server";
import SignInPage from "../app/[locale]/auth/sign-in/page";

test("localized paths preserve identifiers, query strings and hashes without duplicate prefixes", () => {
  expect(localePath("/en/dashboard/documents/abc.123?q=a#notes", "so")).toBe(
    "/so/dashboard/documents/abc.123?q=a#notes",
  );
  expect(localePath("/so", "en")).toBe("/en");
  expect(stripLocale("/something")).toBe("/something");
  for (const path of [
    "/api/postgres/auth/get-session",
    "/_next/static/a.js",
    "https://example.com",
    "//example.com",
  ])
    expect(localePath(path, "so")).toBe(path);
});
describe("locale proxy", () => {
  test("first visit defaults to English even if the browser prefers Somali", () => {
    const response = proxy(
      new NextRequest("https://app.example/?plan=pro", {
        headers: { "accept-language": "so-SO" },
      }),
    );
    expect(response.headers.get("location")).toBe(
      "https://app.example/en?plan=pro",
    );
  });
  test("remembers explicit language and keeps the underlying auth path authoritative", () => {
    const response = proxy(
      new NextRequest("https://app.example/so/dashboard/documents/a.b?x=1", {
        headers: { "x-somverba-locale": "en", "x-somverba-path": "/admin" },
      }),
    );
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-request-x-somverba-locale")).toBe(
      "so",
    );
    expect(response.headers.get("x-middleware-request-x-somverba-path")).toBe(
      "/dashboard/documents/a.b",
    );
    expect(response.cookies.get("SOMVERBA_LOCALE")?.value).toBe("so");
    const remembered = proxy(
      new NextRequest("https://app.example/about", {
        headers: { cookie: "SOMVERBA_LOCALE=so" },
      }),
    );
    expect(remembered.headers.get("location")).toBe(
      "https://app.example/so/about",
    );
  });
  test("leaves API endpoints unprefixed and strips forged backend headers", () => {
    const response = proxy(
      new NextRequest("https://app.example/api/postgres/documents", {
        headers: { "x-somverba-backend": "spoof" },
      }),
    );
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(
      response.headers.get("x-middleware-request-x-somverba-backend"),
    ).toBeNull();
  });
});
test("real locale provider translates SSR controls and keeps source fallback and whitespace", () => {
  const messages = {
    UI: Object.fromEntries(
      Object.entries(so).map(([key, value]) => [messageKey(key), value]),
    ),
  };
  function Example() {
    const ui = useUiText();
    return createElement("button", null, ui(" Save "));
  }
  const markup = renderToStaticMarkup(
    createElement(
      LocaleProvider,
      {
        locale: "so",
        messages,
      },
      createElement(Example),
    ),
  );
  expect(markup).toContain(" Kaydi ");
  expect(translate(messages.UI, "An unmapped source title")).toBe(
    "An unmapped source title",
  );
  expect(new Set(Object.keys(so).map(messageKey)).size).toBe(
    Object.keys(so).length,
  );
});
test("actual sign-in page renders Somali title, labels and language control", () => {
  const messages = {
    UI: Object.fromEntries(
      Object.entries(so).map(([key, value]) => [messageKey(key), value]),
    ),
  };
  const markup = renderToStaticMarkup(
    createElement(
      LocaleProvider,
      {
        locale: "so",
        messages,
      },
      createElement(SignInPage),
    ),
  );
  expect(markup).toContain("Ku soo dhowow mar kale");
  expect(markup).toContain("Dooro luqadda");
  expect(markup).toContain("Furaha sirta");
});
