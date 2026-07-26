import {
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  Feather,
  Languages,
  MousePointer2,
  PenLine,
  Search,
  ShieldCheck,
  Sparkles,
  Wand2,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { ChromeIcon, ExtensionMock } from "@/components/landing/extension";
import { MarketingHeader } from "@/components/marketing/marketing-header";
import { Footer } from "@/components/ui/footer-section";

// Placeholder while the extension isn't in the store yet. Swap for the real
// Chrome Web Store URL once the listing is live.
const CHROME_STORE_URL = "#";

const features = [
  {
    icon: PenLine,
    title: "Grammar & spelling",
    body: "Real-time corrections in any text box on any site: Gmail, Docs, LinkedIn, X, Notion.",
  },
  {
    icon: Wand2,
    title: "One-click rewrite",
    body: "Improve, simplify, expand, shorten, or change tone on the selected text.",
  },
  {
    icon: Feather,
    title: "Clarity score",
    body: "See a live score for the paragraph you're writing and where it can be sharpened.",
  },
  {
    icon: Sparkles,
    title: "Ask SomVerba",
    body: "Type any writing instruction and the extension applies it to the selected text.",
  },
  {
    icon: Search,
    title: "Research on demand",
    body: "Pull relevant academic sources without leaving the page you're writing on.",
  },
  {
    icon: BookOpen,
    title: "Citations inline",
    body: "Drop APA, MLA, or Chicago citations directly at your cursor.",
  },
  {
    icon: Brain,
    title: "Context-aware suggestions",
    body: "Suggestions understand the whole document, not just the sentence at the cursor.",
  },
  {
    icon: Languages,
    title: "Multilingual",
    body: "Write, translate, and rewrite across English, Spanish, French, Arabic, and more.",
  },
  {
    icon: ShieldCheck,
    title: "Private by default",
    body: "Nothing is published or shared. Your writing stays yours.",
  },
];

const steps = [
  {
    label: "01",
    title: "Add the extension",
    body: "One click from the Chrome Web Store. No account needed to install.",
  },
  {
    label: "02",
    title: "Connect your account",
    body: "Open the popup, sign in through the web app, and the extension links itself.",
  },
  {
    label: "03",
    title: "Write with SomVerba anywhere",
    body: "Select text on any page and reach for Improve, Rewrite, Fix, or Ask.",
  },
];

export default function ExtensionPage() {
  return (
    <>
      <MarketingHeader />
      <main className="bg-background text-foreground">
        {/* Hero */}
        <section className="relative overflow-hidden px-5 pt-24 sm:px-8 lg:pt-32">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-10 opacity-50"
            style={{
              backgroundImage:
                "linear-gradient(color-mix(in oklab, var(--foreground) 8%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in oklab, var(--foreground) 8%, transparent) 1px, transparent 1px)",
              backgroundSize: "56px 56px",
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[32rem]"
            style={{
              background:
                "radial-gradient(ellipse 60% 50% at 50% 0%, color-mix(in oklab, var(--primary) 22%, transparent), transparent 70%)",
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-40"
            style={{
              background:
                "linear-gradient(to bottom, transparent, var(--background))",
            }}
          />

          <div className="mx-auto max-w-4xl text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-secondary-foreground shadow-sm">
              <ChromeIcon className="size-3.5 text-primary" />
              SomVerba for Chrome
            </span>
            <h1 className="mt-8 text-balance text-5xl font-semibold leading-[1.02] tracking-[-0.045em] text-foreground sm:text-6xl lg:text-7xl">
              Write better wherever{" "}
              <span className="text-primary">you type.</span>
            </h1>
            <p className="mx-auto mt-7 max-w-2xl text-balance text-lg leading-8 text-muted-foreground">
              The SomVerba browser extension brings the same grammar, tone,
              rewrite, and research tools to every text field in your browser.
              No copy-pasting between tabs.
            </p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
              <a
                href={CHROME_STORE_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="group inline-flex h-12 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 transition hover:opacity-90"
              >
                <ChromeIcon className="size-4" /> Add to Chrome
                <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
              </a>
              <Link
                href="#features"
                className="inline-flex h-12 items-center rounded-full border border-border bg-card px-6 text-sm font-semibold text-foreground transition hover:bg-muted"
              >
                See features
              </Link>
            </div>
            <p className="mt-6 text-xs text-muted-foreground">
              Free while in early access. Works with your SomVerba account.
            </p>
          </div>

          {/* Popup mock */}
          <div className="relative mx-auto mt-20 max-w-3xl">
            <ExtensionMock />
          </div>
        </section>

        {/* Feature grid */}
        <section
          id="features"
          className="border-y border-border bg-muted px-5 py-24 sm:px-8 lg:py-32"
        >
          <div className="mx-auto max-w-6xl">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
                What&apos;s inside
              </p>
              <h2 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
                Everything the web app can do, right in your browser.
              </h2>
            </div>
            <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map(({ icon: Icon, title, body }) => (
                <div
                  key={title}
                  className="rounded-2xl border border-border bg-card p-6"
                >
                  <div className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
                    <Icon className="size-5" />
                  </div>
                  <h3 className="mt-6 font-semibold text-foreground">{title}</h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    {body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section className="mx-auto max-w-6xl px-5 py-24 sm:px-8 lg:py-32">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
              How it works
            </p>
            <h2 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
              Three steps to start.
            </h2>
          </div>
          <div className="mt-14 grid gap-5 md:grid-cols-3">
            {steps.map(({ label, title, body }) => (
              <div
                key={label}
                className="rounded-3xl border border-border bg-card p-8"
              >
                <p className="font-mono text-xs font-semibold text-muted-foreground">
                  {label}
                </p>
                <h3 className="mt-6 text-2xl font-semibold tracking-tight text-foreground">
                  {title}
                </h3>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  {body}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Permissions / trust */}
        <section className="border-y border-border bg-muted px-5 py-24 sm:px-8 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
              What it can access
            </p>
            <h2 className="mt-4 text-4xl font-semibold leading-tight tracking-tight">
              Minimum permissions. Nothing sneaky.
            </h2>
            <ul className="mt-10 grid gap-3 sm:grid-cols-2">
              {[
                "Reads the text you select, only when you invoke an action",
                "Talks to your SomVerba account (signed-in only)",
                "Stores a session token in extension storage",
                "Never reads pages you don't act on",
                "Never sends analytics on your writing",
                "Uninstall anytime; server-side tokens revoke on sign-out",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm">
                  <Check className="mt-0.5 size-4 flex-none text-primary" />
                  <span className="text-secondary-foreground">{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Final CTA */}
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
          <div className="mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-secondary-foreground shadow-sm">
              <Zap className="size-3.5 text-primary" />
              Install in one click
            </span>
            <h2 className="mt-8 text-balance text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
              Bring SomVerba to{" "}
              <span className="text-primary">every text field.</span>
            </h2>
            <p className="mx-auto mt-6 max-w-xl text-lg text-muted-foreground">
              One install. Every page. Same voice, sharper writing.
            </p>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
              <a
                href={CHROME_STORE_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex h-12 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 hover:opacity-90"
              >
                <ChromeIcon className="size-4" /> Add to Chrome
              </a>
              <Link
                href="/auth/sign-up"
                className="inline-flex h-12 items-center rounded-full border border-border bg-card px-6 text-sm font-semibold text-foreground hover:bg-muted"
              >
                <MousePointer2 className="size-4" /> Create an account first
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
