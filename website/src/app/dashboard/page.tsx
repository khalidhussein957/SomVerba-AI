"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { Sparkles } from "lucide-react";

export default function DashboardPage() {
  const user = useQuery(api.users.currentUser);

  return (
    <div className="space-y-8">
      <section>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
          Welcome back
        </p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
          {user === undefined
            ? "Loading your workspace…"
            : user?.name
              ? `Hello, ${user.name}.`
              : "Your workspace is ready."}
        </h1>
        <p className="mt-3 max-w-xl text-base leading-7 text-muted-foreground">
          This is your signed-in home. Start a new document, review recent
          writing, or connect the browser extension to your account.
        </p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card
          title="Start a new document"
          description="Open a fresh page and let SomVerba help you shape it."
        />
        <Card
          title="Continue writing"
          description="Recent drafts and research will appear here once you start."
        />
        <Card
          title="Connect the extension"
          description="Sign in on the SomVerba browser extension to write everywhere."
        />
      </section>
    </div>
  );
}

function Card({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 transition hover:-translate-y-0.5 hover:shadow-md">
      <div className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
        <Sparkles className="size-4" />
      </div>
      <h2 className="mt-6 font-semibold">{title}</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {description}
      </p>
    </div>
  );
}
