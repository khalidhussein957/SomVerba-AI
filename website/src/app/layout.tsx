import type { Metadata } from "next";
import { Suspense } from "react";
import { PostgresQueryProvider } from "@/lib/postgres/client";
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
          <PostgresQueryProvider>
            <Suspense fallback={null}>
              <HashScroller />
            </Suspense>
            {children}
            <Toaster />
          </PostgresQueryProvider>
        </body>
      </html>
  );
  return content;
}
