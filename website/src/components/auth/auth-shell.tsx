import {useUiText} from "@/i18n/use-ui-text";
import {LanguageSwitcher} from '@/i18n/language-switcher';
import { Sparkles } from "lucide-react";
import Image from "next/image";
import {Link as Link} from "@/i18n/navigation";
import {AuthAlternateLink} from './auth-alternate-link';

type AuthShellProps = {
  children: React.ReactNode;
  title: string;
  description: string;
  alternateText: string;
  alternateLabel: string;
  alternateHref: string;
};

export function AuthShell({
  children,
  title,
  description,
  alternateText,
  alternateLabel,
  alternateHref,
}: AuthShellProps) {
  const ui = useUiText();

  return (
    <main className="grid min-h-svh bg-background lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-card text-foreground lg:block">
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 30% 20%, color-mix(in oklab, var(--primary) 22%, transparent), transparent 34%), linear-gradient(145deg, var(--card), var(--muted))",
          }}
        />
        <div
          className="absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              "linear-gradient(color-mix(in oklab, var(--foreground) 8%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in oklab, var(--foreground) 8%, transparent) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        <div className="relative flex h-full flex-col justify-between p-12 xl:p-16">
          <Link
            href="/"
            className="flex items-center gap-2 font-medium text-foreground"
          >
            <Image
              src="/logo.png"
              alt={ui("SomVerba")}
              width={52}
              height={52}
              className="size-12 rounded-xl object-cover"
            />
            <span className="text-base">{ui("SomVerba AI")}</span>
          </Link>
          <div className="max-w-lg">
            <Sparkles className="size-7 text-primary" />
            <p className="mt-8 text-sm font-medium text-muted-foreground">
              {ui("Your AI research and writing partner")}</p>
            <p className="mt-3 text-5xl font-semibold leading-[1.05] tracking-tight">
              {ui("Develop your idea.")}<br />
              {ui("Build your argument.")}<br />
              {ui("Write your next chapter.")}</p>
            <p className="mt-6 max-w-md text-base leading-7 text-muted-foreground">
              {ui("Proposals, sources, chapters, and collaboration in one workspace. Sign in to continue, then choose a paid plan for AI access.")}</p>
          </div>
          <p className="text-sm text-muted-foreground">{ui("Your words stay yours.")}</p>
        </div>
      </section>
      <section className="relative flex flex-col gap-4 border-border p-6 md:p-10 lg:order-2 lg:border-l">
        <div className="flex justify-end"><LanguageSwitcher /></div>
        <div className="flex justify-center gap-2 md:justify-start lg:justify-end">
          <Link
            href="/"
            className="flex items-center gap-2 font-medium text-foreground lg:invisible"
          >
            <Image
              src="/logo.png"
              alt={ui("SomVerba")}
              width={52}
              height={52}
              className="size-12 rounded-xl object-cover"
            />
            <span className="text-base">{ui("SomVerba AI")}</span>
          </Link>
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm">
            <div className="mb-8 space-y-2 text-center">
              <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
              <p className="text-balance text-sm text-muted-foreground">
                {description}
              </p>
            </div>
            {children}
            <p className="mt-6 text-center text-sm text-muted-foreground">
              {alternateText}{" "}
              <AuthAlternateLink
                href={alternateHref}
              >
                {alternateLabel}
              </AuthAlternateLink>
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
