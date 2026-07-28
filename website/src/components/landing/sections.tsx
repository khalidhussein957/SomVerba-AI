"use client";

import {
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  FileText,
  Languages,
  PenLine,
  Search,
  ShieldCheck,
  Sparkles,
  Wand2,
} from "lucide-react";
import Link from "next/link";
import { SectionTitle } from "@/components/landing/section-title";
import { AnimatedContainer } from "@/components/ui/animated-container";

// ─────────────────────────────────────────────────────────────
// What's included: factual capability strip (no fake stats)
// ─────────────────────────────────────────────────────────────
const capabilities = [
  "Grammar &amp; clarity",
  "Rewrite &amp; tone",
  "Academic research",
  "Verified citations",
  "Multilingual writing",
];

export function LandingCapabilities() {
  return (
    <section className="border-y border-border bg-card">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-8 gap-y-3 px-5 py-8 text-sm text-muted-foreground sm:px-8">
        <span className="font-semibold text-foreground">
          Everything you need to write well:
        </span>
        {capabilities.map((c, i) => (
          <span key={c} className="flex items-center gap-2">
            {i > 0 && (
              <span aria-hidden className="size-1 rounded-full bg-border" />
            )}
            <span dangerouslySetInnerHTML={{ __html: c }} />
          </span>
        ))}
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────
// Approach: 3 pillars (Write / Understand / Improve)
// ─────────────────────────────────────────────────────────────
const pillars = [
  {
    step: "01",
    title: "Write freely",
    body: "Type without friction. SomVerba stays out of the way until it can genuinely help.",
    icon: PenLine,
  },
  {
    step: "02",
    title: "Understand deeply",
    body: "See the shape of your argument, not just the sentence in front of you.",
    icon: Brain,
  },
  {
    step: "03",
    title: "Improve deliberately",
    body: "Every suggestion is optional. You accept, reject, or reshape. Nothing ships without you.",
    icon: Sparkles,
  },
];

export function LandingApproach() {
  return (
    <section
      id="product"
      className="mx-auto max-w-7xl px-5 py-24 sm:px-8 lg:py-32"
    >
      <AnimatedContainer>
        <SectionTitle
          centered
          eyebrow="The SomVerba approach"
          title="A calmer loop for better writing."
          description="Great writing isn't just error-free. It's clear, intentional, and connected to what you're trying to say."
        />
      </AnimatedContainer>
      <div className="mt-16 grid gap-5 md:grid-cols-3">
        {pillars.map(({ step, title, body, icon: Icon }, i) => (
          <AnimatedContainer key={step} delay={0.1 + i * 0.1}>
            <div className="group relative rounded-3xl border border-border bg-card p-8 transition hover:-translate-y-1 hover:border-primary/40">
              <div className="flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
                  <Icon className="size-5" />
                </span>
                <span className="font-mono text-xs font-semibold text-muted-foreground">
                  {step}
                </span>
              </div>
              <h3 className="mt-8 text-2xl font-semibold tracking-tight text-foreground">
                {title}
              </h3>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                {body}
              </p>
            </div>
          </AnimatedContainer>
        ))}
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────
// Feature bento: 5 flagship features in a mixed grid
// ─────────────────────────────────────────────────────────────
export function LandingFeatures() {
  return (
    <section className="bg-muted px-5 py-24 sm:px-8 lg:py-32">
      <div className="mx-auto max-w-6xl">
        <AnimatedContainer>
          <SectionTitle
            centered
            eyebrow="Everything you need"
            title="One workspace. Every writing move."
            description="A focused set of tools for the work that matters, from your first sentence to your finished document."
          />
        </AnimatedContainer>

        <div className="mt-16 grid gap-4 md:grid-cols-6 md:grid-rows-2">
          <BentoCard
            className="md:col-span-4 md:row-span-1"
            delay={0.1}
            icon={PenLine}
            eyebrow="In-the-moment"
            title="Grammar, spelling &amp; clarity, as you write."
            body="SomVerba surfaces the smallest, most useful edit. Never a wall of red underlines."
            visual={<GrammarPreview />}
          />
          <BentoCard
            className="md:col-span-2 md:row-span-1"
            delay={0.2}
            icon={Wand2}
            eyebrow="Voice"
            title="Rewrite in a tone that still sounds like you."
          />
          <BentoCard
            className="md:col-span-2 md:row-span-1"
            delay={0.3}
            icon={Search}
            eyebrow="Research"
            title="Find real academic sources, filtered by date &amp; author."
          />
          <BentoCard
            className="md:col-span-4 md:row-span-1"
            delay={0.4}
            icon={BookOpen}
            eyebrow="Citations"
            title="Cite anything, correctly, in one click."
            body="APA, MLA, Chicago, Harvard. Verified, formatted, and inserted where your cursor is."
            visual={<CitationPreview />}
          />
        </div>

        {/* Secondary features row */}
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {[
            {
              icon: FileText,
              title: "One workspace",
              body: "Draft, revise, and manage documents in one place.",
            },
            {
              icon: Languages,
              title: "Multilingual",
              body: "Write and translate across English, Spanish, French, and more.",
            },
            {
              icon: ShieldCheck,
              title: "Your words, yours",
              body: "Nothing published, nothing shared. Your writing stays private.",
            },
          ].map(({ icon, title, body }, i) => (
            <AnimatedContainer key={title} delay={0.1 + i * 0.1}>
              <MiniFeature icon={icon} title={title} body={body} />
            </AnimatedContainer>
          ))}
        </div>
      </div>
    </section>
  );
}

function BentoCard({
  className = "",
  delay = 0.1,
  icon: Icon,
  eyebrow,
  title,
  body,
  visual,
}: {
  className?: string;
  delay?: number;
  icon: React.ComponentType<{ className?: string }>;
  eyebrow: string;
  title: string;
  body?: string;
  visual?: React.ReactNode;
}) {
  return (
    <AnimatedContainer
      delay={delay}
      className={`relative flex flex-col overflow-hidden rounded-3xl border border-border bg-card p-8 ${className}`}
    >
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
        <Icon className="size-4" />
        {eyebrow}
      </div>
      <h3
        className="mt-4 text-xl font-semibold leading-snug tracking-tight text-foreground sm:text-2xl"
        dangerouslySetInnerHTML={{ __html: title }}
      />
      {body && (
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{body}</p>
      )}
      {visual && <div className="mt-6">{visual}</div>}
    </AnimatedContainer>
  );
}

function MiniFeature({
  icon: Icon,
  title,
  body,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  body: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <Icon className="size-5 text-primary" />
      <h4 className="mt-4 font-semibold text-foreground">{title}</h4>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{body}</p>
    </div>
  );
}

function GrammarPreview() {
  return (
    <div className="rounded-2xl border border-border bg-background p-5 shadow-sm">
      <p className="text-sm leading-7 text-foreground">
        The results{" "}
        <span className="rounded bg-primary/15 px-1 text-primary underline decoration-primary decoration-dotted underline-offset-4">
          were very important and
        </span>{" "}
        revealed several{" "}
        <span className="rounded bg-primary/15 px-1 text-primary underline decoration-primary decoration-dotted underline-offset-4">
          meaningful
        </span>{" "}
        findings.
      </p>
      <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
        <span className="grid size-6 place-items-center rounded-full bg-accent text-accent-foreground">
          <Sparkles className="size-3" />
        </span>
        Rewrite for clarity · 2 suggestions
      </div>
    </div>
  );
}

function CitationPreview() {
  return (
    <div className="grid gap-2 rounded-2xl border border-border bg-background p-4">
      {[
        { style: "APA", cite: "Hansen, M. (2024). Climate literacy in higher ed." },
        { style: "MLA", cite: "Hansen, Mia. Climate Literacy in Higher Ed. 2024." },
        { style: "Chicago", cite: "Hansen, Mia. 2024. \"Climate Literacy...\"" },
      ].map(({ style, cite }) => (
        <div
          key={style}
          className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-xs"
        >
          <span className="rounded bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-foreground">
            {style}
          </span>
          <span className="truncate text-muted-foreground">{cite}</span>
          <Check className="ml-auto size-3.5 text-primary" />
        </div>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Research showcase: split layout with mock UI
// ─────────────────────────────────────────────────────────────
export function LandingResearch() {
  const capabilities = [
    "Academic source discovery",
    "Date &amp; author filtering",
    "PDF analysis and summaries",
    "Verified inline citations",
    "Bibliography management",
    "Research collections",
  ];

  return (
    <section
      id="research"
      className="mx-auto max-w-7xl px-5 py-24 sm:px-8 lg:py-32"
    >
      <div className="grid items-center gap-16 lg:grid-cols-2">
        <AnimatedContainer>
          <SectionTitle
            eyebrow="Academic intelligence"
            title="Research smarter. Write with evidence."
            description="Find relevant papers, understand them, and turn them into properly formatted citations, without leaving your draft."
          />
          <div className="mt-10 grid gap-3 sm:grid-cols-2">
            {capabilities.map((item) => (
              <div
                key={item}
                className="flex items-start gap-2 text-sm text-secondary-foreground"
              >
                <span className="mt-0.5 grid size-5 place-items-center rounded-full bg-accent text-accent-foreground">
                  <Check className="size-3" />
                </span>
                <span dangerouslySetInnerHTML={{ __html: item }} />
              </div>
            ))}
          </div>
        </AnimatedContainer>

        <AnimatedContainer delay={0.2} className="relative">
          <div
            aria-hidden
            className="absolute -inset-6 -z-10 rounded-3xl opacity-50 blur-2xl"
            style={{
              background:
                "radial-gradient(ellipse at center, color-mix(in oklab, var(--primary) 25%, transparent), transparent 70%)",
            }}
          />
          <div className="rounded-3xl border border-border bg-card p-6 shadow-xl shadow-foreground/5">
            <div className="flex items-center gap-3 border-b border-border pb-5">
              <div className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
                <Search className="size-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">
                  Research workspace
                </p>
                <p className="text-xs text-muted-foreground">
                  Sources for your next idea
                </p>
              </div>
              <span className="ml-auto rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-semibold text-primary">
                Live
              </span>
            </div>
            <div className="mt-5 space-y-3">
              {[
                { i: 1, label: "Query", value: "climate education, 2020-24" },
                { i: 2, label: "Papers found", value: "142 relevant" },
                { i: 3, label: "Top match", value: "Hansen, M. (2024)" },
                { i: 4, label: "Citation ready", value: "APA · MLA · Chicago" },
              ].map(({ i, label, value }) => (
                <div
                  key={label}
                  className="flex items-center gap-3 rounded-xl border border-border bg-background p-3 text-sm"
                >
                  <span className="grid size-6 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
                    {i}
                  </span>
                  <span className="text-muted-foreground">{label}</span>
                  <span className="ml-auto font-medium text-foreground">
                    {value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </AnimatedContainer>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────
// Pricing: 3 tiers, cleaner layout
// ─────────────────────────────────────────────────────────────
type Tier = {
  name: string;
  planKey: "free" | "pro" | "academic" | "team";
  price: string;
  period?: string;
  blurb: string;
  cta: string;
  featured?: boolean;
  features: string[];
};

// Keep these tiers in sync with `SEED_PLANS` in convex/plans.ts —
// prices displayed here are the monthly USD figures used to seed the
// `plans` table. Yearly saves ~2 months across every paid plan.
const tiers: Tier[] = [
  {
    name: "Free",
    planKey: "free",
    price: "$0",
    blurb: "For everyday writing.",
    cta: "Start free",
    features: [
      "Grammar, spelling &amp; clarity",
      "50 AI actions per month",
      "5 documents · 25 MB file storage",
      "20 research searches per month",
    ],
  },
  {
    name: "Pro",
    planKey: "pro",
    price: "$12",
    period: "/ month",
    blurb: "For advanced writing &amp; tone control.",
    cta: "Start Pro",
    featured: true,
    features: [
      "Everything in Free",
      "500 standard + 200 premium AI actions",
      "100 documents · 500 MB file storage",
      "500 research searches per month",
      "Priority support",
    ],
  },
  {
    name: "Academic",
    planKey: "academic",
    price: "$25",
    period: "/ month",
    blurb: "For research &amp; study.",
    cta: "Start Academic",
    features: [
      "Everything in Pro",
      "2,000 standard + 800 premium AI actions",
      "500 documents · 2 GB file storage",
      "2,000 research searches · citation manager",
      "Academic project intelligence",
    ],
  },
  {
    name: "Team",
    planKey: "team",
    price: "$50",
    period: "/ month",
    blurb: "For collaborating groups.",
    cta: "Start Team",
    features: [
      "Everything in Academic",
      "5,000 standard + 2,000 premium AI actions",
      "Unlimited documents · 10 GB storage",
      "Unlimited research searches",
      "Shared workspace + admin controls",
    ],
  },
];

export function LandingPricing() {
  return (
    <section
      id="pricing"
      className="mx-auto max-w-7xl px-5 py-24 sm:px-8 lg:py-32"
    >
      <AnimatedContainer>
        <SectionTitle
          centered
          eyebrow="Simple pricing"
          title="Start free. Grow when you need to."
          description="Try the writing workspace without a commitment. Upgrade when your work calls for more."
        />
      </AnimatedContainer>

      <div className="mx-auto mt-14 grid max-w-5xl gap-5 md:grid-cols-2 lg:grid-cols-4">
        {tiers.map((tier, index) => {
          const featured = !!tier.featured;
          // Free plan doesn't need a plan-selection cookie — it drops
          // the user straight into the dashboard after sign-up. Paid
          // plans forward the plan key so the post-auth flow can pick
          // it up and start a SNAP checkout automatically.
          const signupHref =
            tier.planKey === "free"
              ? "/auth/sign-up"
              : `/auth/sign-up?plan=${tier.planKey}&interval=month`;
          return (
            <AnimatedContainer
              key={tier.name}
              delay={0.1 + index * 0.1}
              className={
                featured
                  ? "relative rounded-3xl border-2 border-primary bg-card p-8 shadow-2xl shadow-primary/15 lg:-my-3 lg:scale-[1.02]"
                  : "rounded-3xl border border-border bg-card p-8"
              }
            >
              {featured && (
                <span className="absolute -top-3 left-8 rounded-full bg-primary px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-primary-foreground">
                  Most popular
                </span>
              )}
              <p className="font-semibold text-foreground">{tier.name}</p>
              <p className="mt-2 text-sm text-muted-foreground">{tier.blurb}</p>
              <p className="mt-8 text-5xl font-semibold tracking-tight text-foreground">
                {tier.price}
                {tier.period && (
                  <span className="ml-1 text-sm font-normal text-muted-foreground">
                    {tier.period}
                  </span>
                )}
              </p>
              <Link
                href={signupHref}
                className={
                  featured
                    ? "mt-8 block rounded-lg bg-primary py-3 text-center text-sm font-semibold text-primary-foreground hover:opacity-90"
                    : "mt-8 block rounded-lg border border-border bg-background py-3 text-center text-sm font-semibold text-foreground hover:bg-muted"
                }
              >
                {tier.cta}
              </Link>
              <ul className="mt-8 space-y-3 border-t border-border pt-6">
                {tier.features.map((f) => (
                  <li
                    key={f}
                    className="flex items-start gap-2 text-sm text-secondary-foreground"
                  >
                    <Check className="mt-0.5 size-4 flex-none text-primary" />
                    <span dangerouslySetInnerHTML={{ __html: f }} />
                  </li>
                ))}
              </ul>
            </AnimatedContainer>
          );
        })}
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────
// Final CTA: mirrors hero treatment (grid + glow)
// ─────────────────────────────────────────────────────────────
export function LandingCta() {
  return (
    <section className="relative overflow-hidden px-5 py-24 sm:px-8 lg:py-32">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 opacity-40"
        style={{
          backgroundImage:
            "linear-gradient(color-mix(in oklab, var(--foreground) 8%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in oklab, var(--foreground) 8%, transparent) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-full"
        style={{
          background:
            "radial-gradient(ellipse 60% 60% at 50% 100%, color-mix(in oklab, var(--primary) 26%, transparent), transparent 70%)",
        }}
      />
      <AnimatedContainer className="mx-auto max-w-3xl text-center">
        <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-secondary-foreground shadow-sm">
          <Sparkles className="size-3.5 text-primary" />
          Start in 60 seconds
        </span>
        <h2 className="mt-8 text-balance text-4xl font-semibold leading-tight tracking-tight text-foreground sm:text-6xl">
          Your next great idea starts with{" "}
          <span className="text-primary">better writing.</span>
        </h2>
        <p className="mt-6 max-w-xl mx-auto text-lg text-muted-foreground">
          Write clearly. Research confidently. Communicate intelligently.
        </p>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/auth/sign-up"
            className="inline-flex h-12 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 hover:opacity-90"
          >
            Start writing for free <ArrowRight className="size-4" />
          </Link>
          <Link
            href="/#pricing"
            className="inline-flex h-12 items-center rounded-full border border-border bg-card px-6 text-sm font-semibold text-foreground hover:bg-muted"
          >
            See plans
          </Link>
        </div>
      </AnimatedContainer>
    </section>
  );
}
