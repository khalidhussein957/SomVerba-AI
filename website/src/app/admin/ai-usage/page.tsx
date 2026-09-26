"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { AlertTriangle, Loader2 } from "lucide-react";

/** Local mirror of pricing.formatCost — the convex/ai module is Node-
 *  runtime and can't be imported into a client component. Keep the two
 *  in sync by hand. */
function formatCost(microUsd: number | undefined): string {
  if (microUsd === undefined) return "—";
  const dollars = microUsd / 1_000_000;
  if (dollars === 0) return "$0.00";
  if (dollars < 0.01) return `$${dollars.toFixed(4)}`;
  if (dollars < 1) return `$${dollars.toFixed(3)}`;
  return `$${dollars.toFixed(2)}`;
}

export default function AdminAiUsagePage() {
  const stats = useQuery(api.admin.getDashboardStats);
  const errors = useQuery(api.admin.recentAiErrors, { limit: 50 });
  const feedback = useQuery(api.admin.aiFeedbackSummary);
  const workspaces = useQuery(api.admin.listWorkspacesWithPrompts);
  const workspacesWithPrompts =
    workspaces?.filter((w) => w.systemPrompt) ?? [];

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
    {
      label: "Cost today",
      value:
        stats === undefined ? "—" : formatCost(stats.aiCostTodayMicroUsd),
    },
    {
      label: "Cost (30d)",
      value:
        stats === undefined ? "—" : formatCost(stats.aiCostMonthMicroUsd),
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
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
          <h2 className="text-lg font-semibold">Suggestion feedback</h2>
          <span className="text-xs text-muted-foreground">
            Last 30 days, per model and prompt
          </span>
        </div>
        {feedback === undefined ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        ) : feedback.length === 0 ? (
          <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            No AI requests yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  {["Model", "Prompt", "Requests", "Accepted", "👍 / 👎"].map(
                    (h) => (
                      <th key={h} className="px-3 py-2 font-semibold">
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {feedback.map((f) => {
                  const decided = f.accepted + f.rejected;
                  return (
                    <tr
                      key={`${f.model}|${f.promptId}`}
                      className="border-t border-border"
                    >
                      <td className="px-3 py-2 font-mono">{f.model}</td>
                      <td className="px-3 py-2 font-mono text-muted-foreground">
                        {f.promptId ?? "—"}
                      </td>
                      <td className="px-3 py-2">{f.requests}</td>
                      <td className="px-3 py-2">
                        {decided === 0
                          ? "—"
                          : `${Math.round((f.accepted / decided) * 100)}% (${f.accepted}/${decided})`}
                      </td>
                      <td className="px-3 py-2">
                        {f.up} / {f.down}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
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
                  {[e.tier, e.errorCode].map(
                    (badge) =>
                      badge && (
                        <span
                          key={badge}
                          className="rounded-full bg-background px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
                        >
                          {badge}
                        </span>
                      ),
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

      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Workspace AI instructions</h2>
          <span className="text-xs text-muted-foreground">
            Custom prompts shaping every AI output for their team
          </span>
        </div>
        {workspaces === undefined ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        ) : workspacesWithPrompts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-6 text-center text-sm text-muted-foreground">
            No workspaces have set custom AI instructions.
          </div>
        ) : (
          <ul className="grid gap-2">
            {workspacesWithPrompts.map((w) => (
              <li
                key={w._id}
                className="rounded-xl border border-primary/20 bg-primary/5 p-4"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-foreground">
                    {w.name}
                  </span>
                  {w.personal && (
                    <span className="rounded-full bg-background px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      personal
                    </span>
                  )}
                  <span className="ml-auto text-muted-foreground">
                    {w.memberCount} member{w.memberCount === 1 ? "" : "s"}
                    {w.ownerEmail ? ` · owner: ${w.ownerEmail}` : ""}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">
                  {w.systemPrompt}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
