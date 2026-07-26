"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { AlertTriangle, Loader2 } from "lucide-react";

export default function AdminAiUsagePage() {
  const stats = useQuery(api.admin.getDashboardStats);
  const errors = useQuery(api.admin.recentAiErrors, { limit: 50 });

  const cards = [
    { label: "Requests today", value: stats?.aiRequestsToday ?? "—" },
    { label: "Errors today", value: stats?.aiErrorsToday ?? "—" },
    {
      label: "Error rate",
      value:
        stats && stats.aiRequestsToday > 0
          ? `${((stats.aiErrorsToday / stats.aiRequestsToday) * 100).toFixed(1)}%`
          : "—",
    },
  ];

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Admin
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          AI Usage
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Live view of upstream provider errors. When a provider fails,
          SomVerba automatically falls back to the next available model.
          Failed attempts are logged here so you can act on the root cause.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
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

      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Recent errors</h2>
          <span className="text-xs text-muted-foreground">
            Newest 50 upstream failures across all users
          </span>
        </div>

        {errors === undefined && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        )}

        {errors && errors.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
            No AI errors on record. Nice.
          </div>
        )}

        {errors && errors.length > 0 && (
          <ul className="grid gap-2">
            {errors.map((e) => (
              <li
                key={e._id}
                className="rounded-xl border border-destructive/20 bg-destructive/5 p-4"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <AlertTriangle className="size-3.5 text-destructive" />
                  <span className="font-semibold text-destructive">
                    {e.feature}
                  </span>
                  <span className="font-mono text-muted-foreground">
                    {e.model}
                  </span>
                  {e.tier && (
                    <span className="rounded-full bg-background px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      {e.tier}
                    </span>
                  )}
                  <span className="ml-auto text-muted-foreground">
                    {new Date(e._creationTime).toLocaleString()}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">
                  {e.errorMessage ?? "(no error message)"}
                </p>
                {e.userEmail && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    User: {e.userEmail}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
