import {
  convexAuthNextjsMiddleware,
  createRouteMatcher,
  nextjsMiddlewareRedirect,
} from "@convex-dev/auth/nextjs/server";
import { NextResponse, NextRequest, type NextFetchEvent } from "next/server";

const isProtectedRoute = createRouteMatcher(["/dashboard(.*)", "/admin(.*)"]);
const isAuthPage = createRouteMatcher([
  "/auth/sign-in",
  "/auth/sign-up",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/verify-email",
]);

const convexMiddleware = convexAuthNextjsMiddleware(async (request, { convexAuth }) => {
  const isAuthed = await convexAuth.isAuthenticated();

  if (isAuthPage(request) && isAuthed) {
    return nextjsMiddlewareRedirect(request, "/dashboard");
  }
  if (isProtectedRoute(request) && !isAuthed) {
    return nextjsMiddlewareRedirect(request, "/auth/sign-in");
  }
});

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  const path = request.nextUrl.pathname;
  // PostgreSQL routes validate their own Better Auth sessions. Never accept a
  // Convex cookie as authentication for the new backend.
  const headers = new Headers(request.headers);
  const postgres = path === "/postgres" || path.startsWith("/postgres/") || path.startsWith("/api/postgres/");
  headers.set("x-somverba-backend", postgres ? "postgres" : "convex");
  if (postgres) return NextResponse.next({ request: { headers } });
  return convexMiddleware(new NextRequest(request, { headers }), event);
}

export const config = {
  matcher: [
    "/((?!_next|.*\\..*).*)",
    "/",
    "/(api|trpc)(.*)",
  ],
};
