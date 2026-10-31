import { NextResponse, type NextRequest } from "next/server";
import { isLocale, localePath, stripLocale } from "./i18n/paths";

/** Authentication is checked in server layouts and every API handler. */
export default function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  const path = request.nextUrl.pathname;
  const segment = path.split("/")[1];
  const api = /^\/(api|trpc)(\/|$)/.test(path);
  const locale = isLocale(segment)
    ? segment
    : isLocale(request.cookies.get("SOMVERBA_LOCALE")?.value ?? "")
      ? (request.cookies.get("SOMVERBA_LOCALE")!.value as "en" | "so")
      : "en";
  headers.set("x-somverba-path", stripLocale(path));
  headers.set("x-somverba-locale", locale);
  headers.set("x-somverba-search", request.nextUrl.search);
  headers.delete("x-somverba-backend");
  if (api) return NextResponse.next({ request: { headers } });
  const target = request.nextUrl.clone();
  if (!isLocale(segment)) {
    target.pathname = localePath(path, locale);
    return NextResponse.redirect(target);
  }
  const response = NextResponse.next({ request: { headers } });
  response.cookies.set("SOMVERBA_LOCALE", locale, {
    path: "/",
    sameSite: "lax",
    maxAge: 31536000,
    secure: request.nextUrl.protocol === "https:",
  });
  return response;
}
export const config = {
  matcher: [
    "/((?!_next|.*\\..*).*)",
    "/(api|trpc)(.*)",
    "/dashboard/:path*",
    "/admin/:path*",
    "/auth/:path*",
    "/en/:path*",
    "/so/:path*",
  ],
};
