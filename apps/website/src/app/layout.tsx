import type { Metadata } from "next";
import { Suspense } from "react";
import { PostgresQueryProvider } from "@/lib/postgres/client";
import { HashScroller } from "@/components/hash-scroller";
import { AppDialogs } from "@/components/app-dialogs";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { headers } from "next/headers";
import { localePath } from "@/i18n/paths";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const incoming = await headers();
  const pathname = incoming.get("x-somverba-path") ?? "/";
  const base = process.env.SITE_URL ?? process.env.NEON_AUTH_URL;
  return {
    title: "SomVerba AI",
    description:
      locale === "so"
        ? "Si kalsooni leh wax ugu qor SomVerba AI."
        : "Write with confidence using SomVerba AI.",
    ...(base
      ? {
          metadataBase: new URL(base),
          alternates: {
            canonical: localePath(pathname, locale === "so" ? "so" : "en"),
            languages: {
              en: localePath(pathname, "en"),
              so: localePath(pathname, "so"),
              "x-default": localePath(pathname, "en"),
            },
          },
        }
      : {}),
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const content = (
    <html lang={locale} className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <NextIntlClientProvider>
          <PostgresQueryProvider>
            <Suspense fallback={null}>
              <HashScroller />
              <AppDialogs />
            </Suspense>
            {children}
            <Toaster />
          </PostgresQueryProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
  return content;
}
