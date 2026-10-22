import { ConvexAuthNextjsServerProvider } from "@convex-dev/auth/nextjs/server";
import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { ConvexClientProvider } from "@/components/convex-client-provider";
import { HashScroller } from "@/components/hash-scroller";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "SomVerba AI",
  description: "Write with confidence using SomVerba AI.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const content = (
      <html lang="en" className="h-full antialiased">
        <body className="min-h-full flex flex-col">
          <ConvexClientProvider>
            <Suspense fallback={null}>
              <HashScroller />
            </Suspense>
            {children}
            <Toaster />
          </ConvexClientProvider>
        </body>
      </html>
  );
  return (await headers()).get("x-somverba-backend") === "postgres" ? content
    : <ConvexAuthNextjsServerProvider>{content}</ConvexAuthNextjsServerProvider>;
}
