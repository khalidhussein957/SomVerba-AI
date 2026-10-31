import {useUiText} from "@/i18n/use-ui-text";
import { ArrowUpRight, Clock, Mail, MessageSquare } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import { MarketingHeader } from "@/components/marketing/marketing-header";
import { Footer } from "@/components/ui/footer-section";
import { ContactForm } from "@/components/contact-form";

const contactPoints = [
  {
    icon: Mail,
    label: "Email",
    value: "hello@somverba.ai",
    hint: "For anything general.",
  },
  {
    icon: MessageSquare,
    label: "Partnerships",
    value: "partners@somverba.ai",
    hint: "Universities, publishers, education.",
  },
  {
    icon: Clock,
    label: "Response time",
    value: "We’ll reply by email",
    hint: "Send your draft from your email app to contact us.",
  },
];

export default function ContactPage() {
  const ui = useUiText();

  return (
    <>
      <MarketingHeader />
      <main className="bg-background text-foreground">
        <section className="relative overflow-hidden px-5 pt-24 sm:px-8 lg:pt-32">
          <div
            className="absolute inset-x-0 top-0 -z-10 h-72 opacity-70"
            style={{
              background:
                "radial-gradient(ellipse at 50% 0%, color-mix(in oklab, var(--primary) 20%, transparent), transparent 65%)",
            }}
          />
          <div className="mx-auto max-w-3xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
              {ui("Contact")}</p>
            <h1 className="mt-6 text-5xl font-semibold leading-tight tracking-tight sm:text-6xl">
              {ui("Let's make writing better,")}{" "}
              <span className="text-primary">{ui("together.")}</span>
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-base leading-7 text-muted-foreground">
              {ui("Questions, ideas, partnerships, feedback. We want to hear from you.")}</p>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-12 px-5 py-24 sm:px-8 lg:grid-cols-[0.9fr_1.1fr] lg:py-28">
          {/* Left: contact points */}
          <div className="space-y-5">
            {contactPoints.map(({ icon: Icon, label, value, hint }) => (
              <div
                key={label}
                className="flex gap-4 rounded-2xl border border-border bg-card p-5"
              >
                <span className="mt-0.5 grid size-10 flex-none place-items-center rounded-xl bg-accent text-accent-foreground">
                  <Icon className="size-5" />
                </span>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                    {ui(label)}
                  </p>
                  <p className="mt-1.5 text-base font-semibold text-foreground">
                    {ui(value)}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{ui(hint)}</p>
                </div>
              </div>
            ))}
            <Link
              href="/#faq"
              className="group flex items-center justify-between rounded-2xl border border-dashed border-border bg-muted p-5 text-sm text-secondary-foreground transition hover:border-primary/60 hover:text-foreground"
            >
              <span>{ui("Have a common question? Check the FAQ first.")}</span>
              <ArrowUpRight className="size-4 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          </div>

          {/* Right: form */}
          <ContactForm />
        </section>
      </main>
      <Footer />
    </>
  );
}
