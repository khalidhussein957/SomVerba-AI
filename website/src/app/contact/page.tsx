import { ArrowUpRight, Clock, Mail, MessageSquare, Send } from "lucide-react";
import Link from "next/link";
import { MarketingHeader } from "@/components/marketing/marketing-header";
import { Footer } from "@/components/ui/footer-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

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
    value: "Within 2 business days",
    hint: "We read every message.",
  },
];

export default function ContactPage() {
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
              Contact
            </p>
            <h1 className="mt-6 text-5xl font-semibold leading-tight tracking-tight sm:text-6xl">
              Let&apos;s make writing better,{" "}
              <span className="text-primary">together.</span>
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-base leading-7 text-muted-foreground">
              Questions, ideas, partnerships, feedback. We want to hear from
              you.
            </p>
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
                    {label}
                  </p>
                  <p className="mt-1.5 text-base font-semibold text-foreground">
                    {value}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
                </div>
              </div>
            ))}
            <Link
              href="/#faq"
              className="group flex items-center justify-between rounded-2xl border border-dashed border-border bg-muted p-5 text-sm text-secondary-foreground transition hover:border-primary/60 hover:text-foreground"
            >
              <span>Have a common question? Check the FAQ first.</span>
              <ArrowUpRight className="size-4 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          </div>

          {/* Right: form */}
          <form className="rounded-3xl border border-border bg-card p-6 shadow-xl shadow-foreground/5 sm:p-9">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
              Send a message
            </p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight">
              Tell us what&apos;s on your mind.
            </h2>
            <div className="mt-8 grid gap-5">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="name">Name</Label>
                  <Input id="name" placeholder="Your name" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="you@example.com"
                  />
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="subject">Subject</Label>
                <Input id="subject" placeholder="What's this about?" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="message">Message</Label>
                <textarea
                  id="message"
                  rows={6}
                  placeholder="How can we help?"
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="flex flex-col-reverse items-start justify-between gap-3 sm:flex-row sm:items-center">
                <p className="text-xs text-muted-foreground">
                  We reply within two business days.
                </p>
                <Button type="button" className="w-full sm:w-fit">
                  <Send className="size-4" /> Send message
                </Button>
              </div>
            </div>
          </form>
        </section>
      </main>
      <Footer />
    </>
  );
}
