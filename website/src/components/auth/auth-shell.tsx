import { Sparkles } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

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
              alt="SomVerba"
              width={52}
              height={52}
              className="size-12 rounded-xl object-cover"
            />
            <span className="text-base">SomVerba AI</span>
          </Link>
          <div className="max-w-lg">
            <Sparkles className="size-7 text-primary" />
            <p className="mt-8 text-sm font-medium text-muted-foreground">
              The intelligent writing workspace
            </p>
            <p className="mt-3 text-5xl font-semibold leading-[1.05] tracking-tight">
              Write better.
              <br />
              Think clearer.
              <br />
              Go further.
            </p>
            <p className="mt-6 max-w-md text-base leading-7 text-muted-foreground">
              A calmer space for grammar, rewriting, research, and ideas that
              deserve to go somewhere.
            </p>
          </div>
          <p className="text-sm text-muted-foreground">Your words stay yours.</p>
        </div>
      </section>
      <section className="relative flex flex-col gap-4 border-border p-6 md:p-10 lg:order-2 lg:border-l">
        <div className="flex justify-center gap-2 md:justify-start lg:justify-end">
          <Link
            href="/"
            className="flex items-center gap-2 font-medium text-foreground lg:invisible"
          >
            <Image
              src="/logo.png"
              alt="SomVerba"
              width={52}
              height={52}
              className="size-12 rounded-xl object-cover"
            />
            <span className="text-base">SomVerba AI</span>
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
              <Link
                href={alternateHref}
                className="font-medium text-foreground underline underline-offset-4"
              >
                {alternateLabel}
              </Link>
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
