"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

export default function AdminOverviewPage() {
  const stats = useQuery(api.admin.getDashboardStats);
  const plans = useQuery(api.admin.listPlans);
  const seed = useMutation(api.admin.seedPlans);

  const cards = [
    { label: "Total users", value: stats?.totalUsers ?? "—" },
    { label: "Plans configured", value: stats?.totalPlans ?? "—" },
    { label: "AI requests today", value: stats?.aiRequestsToday ?? "—" },
    { label: "Errors today", value: stats?.aiErrorsToday ?? "—" },
  ];

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Admin
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Control room
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Quick pulse of the deployment. Head into the sidebar sections for
          full editing.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(({ label, value }) => (
          <div
            key={label}
            className="rounded-2xl border border-border bg-card p-5"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {label}
            </p>
            <p className="mt-3 text-3xl font-semibold tracking-tight text-foreground">
              {value}
            </p>
          </div>
        ))}
      </div>

      {plans && plans.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-muted p-6 text-sm">
          <p className="font-semibold text-foreground">
            No plans configured yet.
          </p>
          <p className="mt-1 text-muted-foreground">
            Seed the default Free / Pro / Academic plans so users can start
            using AI actions.
          </p>
          <Button
            className="mt-4"
            onClick={async () => {
              try {
                const res = await seed({});
                toast.success(`Seeded ${res.inserted} plan(s).`);
              } catch (err) {
                toast.error(
                  errorMessage(err, "Seed failed."),
                );
              }
            }}
          >
            Seed default plans
          </Button>
        </div>
      )}
    </div>
  );
}
