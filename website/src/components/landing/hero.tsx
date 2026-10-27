"use client";

import { ArrowRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { WorkspacePreview } from "@/components/landing/workspace-preview";
import { AnimatedContainer } from "@/components/ui/animated-container";

export function LandingHero() {
  return (
    <section className="relative overflow-hidden px-5 pb-16 pt-28 sm:px-8 sm:pb-24 sm:pt-32">
      {/* grid background */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 opacity-50"
        style={{
          backgroundImage:
            "linear-gradient(color-mix(in oklab, var(--foreground) 8%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in oklab, var(--foreground) 8%, transparent) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
        }}
      />
      {/* primary glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[36rem]"
        style={{
          background:
            "radial-gradient(ellipse 60% 50% at 50% 0%, color-mix(in oklab, var(--primary) 22%, transparent), transparent 70%)",
        }}
      />
      {/* fade grid at bottom */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-52"
        style={{
          background:
            "linear-gradient(to bottom, transparent, var(--background))",
        }}
      />

      <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
        <AnimatedContainer onMount delay={0}>
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-secondary-foreground shadow-sm">
            <Sparkles className="size-3.5 text-primary" />
            The intelligent writing workspace
          </span>
        </AnimatedContainer>

        <AnimatedContainer onMount delay={0.1}>
          <h1 className="mt-8 text-balance text-5xl font-semibold leading-[1.02] tracking-[-0.045em] text-foreground sm:text-6xl lg:text-7xl">
            Write better.{" "}
            <span className="text-primary">Think clearer.</span>
            <br />
            <span className="text-secondary-foreground">Go further.</span>
          </h1>
        </AnimatedContainer>

        <AnimatedContainer onMount delay={0.25}>
          <p className="mt-7 max-w-2xl text-balance text-lg leading-8 text-muted-foreground">
            SomVerba AI helps you turn ideas into clear, confident writing. Fix
            grammar, sharpen tone, rewrite naturally, and research real academic
            sources, all in one calm workspace.
          </p>
        </AnimatedContainer>

        <AnimatedContainer onMount delay={0.4}>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/auth/sign-up?plan=free"
              className="group inline-flex h-12 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 transition hover:opacity-90"
            >
              Start writing for free
              <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
            </Link>
            <Link
              href="#product"
              className="inline-flex h-12 items-center rounded-full border border-border bg-card px-6 text-sm font-semibold text-foreground transition hover:bg-muted"
            >
              See how it works
            </Link>
          </div>
        </AnimatedContainer>

        <AnimatedContainer onMount delay={0.55}>
          <p className="mt-6 text-xs text-muted-foreground">
            No credit card required · Start writing in seconds
          </p>
        </AnimatedContainer>
      </div>

      {/* Floating preview */}
      <AnimatedContainer onMount delay={0.6}>
        <div className="relative mx-auto mt-20 max-w-6xl">
          <div
            aria-hidden
            className="absolute -inset-6 -z-10 rounded-3xl opacity-70 blur-2xl"
            style={{
              background:
                "radial-gradient(ellipse at center, color-mix(in oklab, var(--primary) 28%, transparent), transparent 70%)",
            }}
          />
          <div className="rounded-2xl border border-border bg-card p-2 shadow-2xl shadow-foreground/10 sm:p-3">
            <WorkspacePreview />
          </div>
        </div>
      </AnimatedContainer>
    </section>
  );
}
