import {useUiText} from "@/i18n/use-ui-text";
import {
  ArrowRight,
  Brain,
  Compass,
  Feather,
  Layers,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import { MarketingHeader } from "@/components/marketing/marketing-header";
import { Footer } from "@/components/ui/footer-section";

const principles = [
  {
    icon: Feather,
    title: "Clarity over cleverness",
    body: "Every suggestion should make your meaning easier to see, never harder.",
  },
  {
    icon: Brain,
    title: "Context is the feature",
    body: "Good writing help understands the whole document, not just the sentence.",
  },
  {
    icon: ShieldCheck,
    title: "Your voice stays yours",
    body: "You approve, reject, or reshape every change. Nothing ships without you.",
  },
];

const chapters = [
  {
    icon: Compass,
    label: "The problem",
    body: "Most writing tools flag errors. Very few help you think. The ones that do usually flatten your voice in the process.",
  },
  {
    icon: Sparkles,
    label: "The idea",
    body: "A calmer workspace where grammar, rewriting, research, and citations live in one place, and every suggestion is context-aware.",
  },
  {
    icon: Layers,
    label: "The plan",
    body: "Ship the essentials first, then layer in academic research, citations, and a browser extension so SomVerba goes where you write.",
  },
];

export default function AboutPage() {
  const ui = useUiText();

  return (
    <>
      <MarketingHeader />
      <main className="bg-background text-foreground">
        {/* Hero */}
        <section className="relative overflow-hidden px-5 pt-24 sm:px-8 lg:pt-32">
          <div
            className="absolute inset-x-0 top-0 -z-10 h-96 opacity-70"
            style={{
              background:
                "radial-gradient(ellipse at 50% 0%, color-mix(in oklab, var(--primary) 22%, transparent), transparent 70%)",
            }}
          />
          <div className="mx-auto max-w-4xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
              {ui("About SomVerba")}</p>
            <h1 className="mt-6 text-5xl font-semibold leading-[1.05] tracking-tight sm:text-7xl">
              {ui("Better writing starts with")}{" "}
              <span className="text-primary">{ui("clearer thinking.")}</span>
            </h1>
            <p className="mx-auto mt-7 max-w-2xl text-lg leading-8 text-muted-foreground">
              {ui("SomVerba is a calmer, more intelligent workspace for the people who want their ideas to be understood.")}</p>
          </div>
        </section>

        {/* Story: 3 chapters */}
        <section className="mx-auto max-w-5xl px-5 py-24 sm:px-8 lg:py-28">
          <div className="grid gap-10 sm:grid-cols-3">
            {chapters.map(({ icon: Icon, label, body }, i) => (
              <div key={label} className="relative">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-lg bg-accent text-accent-foreground">
                    <Icon className="size-4" />
                  </span>
                  <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                    {ui("Ch. ")}{String(i + 1).padStart(2, "0")} · {ui(label)}
                  </span>
                </div>
                <p className="mt-6 text-lg font-medium leading-8 text-foreground">
                  {ui(body)}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Principles */}
        <section className="border-y border-border bg-muted px-5 py-24 sm:px-8 lg:py-28">
          <div className="mx-auto max-w-6xl">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
                {ui("How we work")}</p>
              <h2 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
                {ui("Three principles that shape every decision.")}</h2>
            </div>
            <div className="mt-14 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-3">
              {principles.map(({ icon: Icon, title, body }) => (
                <div key={title} className="bg-card p-8">
                  <Icon className="size-6 text-primary" />
                  <h3 className="mt-8 text-lg font-semibold">{ui(title)}</h3>
                  <p className="mt-3 text-sm leading-6 text-muted-foreground">
                    {ui(body)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Quote / mission panel */}
        <section className="px-5 py-24 sm:px-8 lg:py-32">
          <div className="mx-auto max-w-5xl rounded-3xl bg-foreground px-8 py-16 text-background sm:px-14">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
              {ui("Our mission")}</p>
            <p className="mt-6 max-w-3xl text-3xl font-semibold leading-tight sm:text-4xl">
              {ui("Write with confidence. Research with purpose. Make your ideas matter, without losing the voice that made them yours.")}</p>
            <Link
              href="/auth/sign-up"
              className="mt-10 inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground hover:opacity-90"
            >
              {ui("Start writing free ")}<ArrowRight className="size-4" />
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
