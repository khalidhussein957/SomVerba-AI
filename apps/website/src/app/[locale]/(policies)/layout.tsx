import type { ReactNode } from "react";
import { MarketingHeader } from "@/components/marketing/marketing-header";
import { Footer } from "@/components/ui/footer-section";

export default function PolicyLayout({ children }: { children: ReactNode }) {
  return <><MarketingHeader /><main className="mx-auto max-w-3xl px-6 pt-28 pb-20 text-foreground [&_h1]:text-4xl [&_h1]:font-semibold [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-semibold [&_p]:mt-4 [&_p]:leading-7 [&_a]:underline [&_a]:underline-offset-4">{children}</main><Footer /></>;
}
