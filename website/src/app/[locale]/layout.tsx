import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/paths";
export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  if (!isLocale((await params).locale)) notFound();
  return children;
}
