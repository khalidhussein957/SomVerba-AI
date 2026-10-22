"use client";

import { ConvexAuthNextjsProvider } from "@convex-dev/auth/nextjs";
import { ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
let convex: ConvexReactClient | undefined;

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/postgres" || pathname.startsWith("/postgres/")) return children;
  if (!convexUrl) throw new Error("NEXT_PUBLIC_CONVEX_URL is not set. Add it to .env.local.");
  convex ??= new ConvexReactClient(convexUrl);
  return (
    <ConvexAuthNextjsProvider client={convex}>
      {children}
    </ConvexAuthNextjsProvider>
  );
}
