"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { ExtensionInstallLink } from '@/components/extension-install-link';
import { ArrowRight, MousePointer2, Sparkles, Wand2, Zap } from "lucide-react";
import Image from "next/image";
import {Link as Link} from "@/i18n/navigation";
import { SectionTitle } from "@/components/landing/section-title";
import { AnimatedContainer } from "@/components/ui/animated-container";

export function ChromeIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.15" />
      <circle cx="12" cy="12" r="4" fill="currentColor" />
      <circle cx="12" cy="12" r="2.4" fill="var(--card)" />
    </svg>
  );
}

const perks = [
  {
    icon: MousePointer2,
    title: "Works wherever you type",
    body: "Gmail, Docs, LinkedIn, Notion, X. The extension attaches to any text field on any page.",
  },
  {
    icon: Wand2,
    title: "One-click improve, rewrite, or fix",
    body: "Select any text and pick an action from the popup. Your change lands where your cursor is.",
  },
  {
    icon: Zap,
    title: "Instant clarity checks",
    body: "See a live clarity score for the paragraph you're writing, right where you're writing it.",
  },
];

export function LandingExtension() {
  const ui = useUiText();

  return (
    <section
      id="extension"
      className="mx-auto max-w-7xl px-5 py-24 sm:px-8 lg:py-32"
    >
      <div className="grid items-center gap-16 lg:grid-cols-2">
        <AnimatedContainer>
          <SectionTitle
            eyebrow="Browser extension"
            title={ui("Write everywhere with SomVerba.")}
            description={ui("The extension brings the same grammar, tone, and rewrite tools to every text field in your browser, without copy-pasting between tabs.")}
          />
          <div className="mt-8 space-y-4">
            {perks.map(({ icon: Icon, title, body }) => (
              <div key={title} className="flex gap-4">
                <span className="mt-0.5 grid size-9 flex-none place-items-center rounded-lg bg-accent text-accent-foreground">
                  <Icon className="size-4" />
                </span>
                <div>
                  <p className="font-semibold text-foreground">{ui(title)}</p>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    {ui(body)}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-10 flex flex-wrap items-center gap-3">
            <ExtensionInstallLink className="inline-flex h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground" />
            <Link
              href="/extension"
              className="inline-flex h-11 items-center gap-1 rounded-full border border-border bg-card px-5 text-sm font-semibold text-foreground transition hover:bg-muted"
            >
              {ui("Learn more ")}<ArrowRight className="size-4" />
            </Link>
          </div>
        </AnimatedContainer>

        <AnimatedContainer delay={0.2}>
          <ExtensionMock />
        </AnimatedContainer>
      </div>
    </section>
  );
}

/** Simplified visual mock of the extension popup, rendered with tokens. */
export function ExtensionMock() {
  const ui = useUiText();

  return (
    <div className="relative mx-auto max-w-sm">
      <div
        aria-hidden
        className="absolute -inset-8 -z-10 rounded-3xl opacity-60 blur-2xl"
        style={{
          background:
            "radial-gradient(ellipse at center, color-mix(in oklab, var(--primary) 30%, transparent), transparent 70%)",
        }}
      />
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-foreground/10">
        {/* Popup header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Image
              src="/logo.png"
              alt=""
              width={28}
              height={28}
              className="size-7 rounded-md object-cover"
            />
            {ui("SomVerba ")}<span className="font-normal text-primary">{ui("AI")}</span>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-semibold text-primary">
            <span className="size-1.5 rounded-full bg-primary" />
            {ui("Signed in")}</span>
        </div>

        {/* Greeting */}
        <div className="p-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
            {ui("Good morning")}</p>
          <p className="mt-1 text-lg font-semibold tracking-tight text-foreground">
            {ui("Ready to sharpen your writing?")}</p>
        </div>

        {/* Selected text card */}
        <div className="mx-4 rounded-xl border border-border bg-background p-3">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-foreground">
            <span className="size-1.5 rounded-full bg-primary" />
            {ui("Selected text detected")}</div>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            {ui("“The results were very important and revealed several meaningful findings.”")}</p>
        </div>

        {/* Ask panel */}
        <div className="m-4 rounded-xl border border-primary/30 bg-primary/5 p-3">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-foreground">
            <Sparkles className="size-3 text-primary" />
            {ui("Ask SomVerba")}</div>
          <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-primary/30 bg-card px-2 py-1.5">
            <span className="flex-1 text-xs text-muted-foreground">
              {ui("Make this more professional")}</span>
            <span className="grid size-6 place-items-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
              ↑
            </span>
          </div>
        </div>

        {/* Actions grid */}
        <div className="mx-4 mb-4 grid grid-cols-3 gap-1.5">
          {["✦ Improve", "↻ Rewrite", "✓ Fix", "◉ Tone", "≡ Shorten", "↗ Expand"].map(
            (label) => (
              <div
                key={label}
                className="rounded-lg border border-border bg-card px-2 py-1.5 text-center text-[10px] font-semibold text-foreground"
              >
                {ui(label)}
              </div>
            ),
          )}
        </div>
      </div>
    </div>
  );
}
