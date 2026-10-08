"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Building2,
  Check,
  ExternalLink,
  Loader2,
  ReceiptText,
  RotateCcw,
  Users2,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CreditsCard } from "@/components/dashboard/credits-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatUsdCents } from "@/lib/format";
import { cn, errorMessage } from "@/lib/utils";
import { useUIStore } from "@/stores/ui";

/**
 * Workspace-scoped billing surface. Sits alongside the per-user
 * `/dashboard/subscription` page but talks to the workspaceBilling
 * API — plan choice, seat count, cancel/resume/portal are all
 * per-workspace. Follows the sidebar's active workspace so admins
 * don't juggle two switchers.
 *
 * Non-admin members see the read-only summary (plan, seats in use)
 * so a viewer can tell whether the workspace is over-quota — they
 * just can't act on it.
 */

type BillingInterval = "month" | "year";
type WorkspaceSummary = NonNullable<
  FunctionReturnType<typeof api.workspaceBilling.forWorkspace>
>;
type TeamPlan = FunctionReturnType<
  typeof api.workspaceBilling.teamPlans
>[number];
type WorkspaceInvoice = FunctionReturnType<
  typeof api.workspaceBilling.invoicesFor
>[number];

export default function WorkspaceBillingPage() {
  const activeId = useUIStore((s) => s.activeWorkspaceId);
  const workspaces = useQuery(api.workspaces.listMine);
  const active = workspaces?.find((w) => w._id === activeId) ?? null;
  const summary = useQuery(
    api.workspaceBilling.forWorkspace,
    activeId ? { workspaceId: activeId } : "skip",
  );
  const invoices = useQuery(
    api.workspaceBilling.invoicesFor,
    activeId && summary?.isAdmin
      ? { workspaceId: activeId, limit: 12 }
      : "skip",
  );
  const plans = useQuery(api.workspaceBilling.teamPlans, {});

  return (
    <div className="mx-auto max-w-4xl px-5 py-8 sm:px-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Workspace billing
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {active?.name ?? "Choose a workspace"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Plan, seats, and invoices for this workspace. Personal plans
          on {" "}
          <a
            href="/dashboard/subscription"
            className="text-primary underline-offset-4 hover:underline"
          >
            your personal subscription page
          </a>
          .
        </p>
      </header>

      {!activeId ? (
        <EmptyState
          title="Pick a workspace"
          body="Use the sidebar switcher to choose the workspace to bill."
        />
      ) : active?.personal ? (
        <EmptyState
          title="Personal workspace"
          body="Personal workspaces bill through your individual subscription — this page is for team workspaces."
        />
      ) : summary === undefined ? (
        <Loading />
      ) : (
        <>
          <SummaryCard summary={summary} workspaceId={activeId} />
          <div className="mt-8">
            <CreditsCard workspaceId={activeId} canBuy={summary.isAdmin} />
          </div>
          {summary.isAdmin && plans && (
            <PlanPicker
              currentPlanKey={summary.planKey}
              workspaceId={activeId}
              seatsInUse={summary.seatsInUse}
              plans={plans}
            />
          )}
          {summary.isAdmin && invoices !== undefined && (
            <InvoicesTable invoices={invoices} />
          )}
        </>
      )}
    </div>
  );
}

function SummaryCard({
  summary,
  workspaceId,
}: {
  summary: WorkspaceSummary;
  workspaceId: Id<"workspaces">;
}) {
  const cancel = useAction(api.workspaceBilling.cancel);
  const resume = useAction(api.workspaceBilling.resume);
  const openPortal = useAction(api.workspaceBilling.openPortal);
  const [cancelling, setCancelling] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [opening, setOpening] = useState(false);

  const seatFraction = summary.seatLimit
    ? summary.seatsInUse / summary.seatLimit
    : 0;
  const overCap = summary.seatsInUse > summary.seatLimit;
  const pendingCancel =
    summary.snapSubscriptionId !== undefined &&
    summary.cancelAtPeriodEnd === true;

  const returnUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/dashboard/workspace/billing`
      : "/dashboard/workspace/billing";

  const onCancel = async () => {
    if (
      !window.confirm(
        "Cancel this workspace's subscription at the end of the current period?",
      )
    )
      return;
    setCancelling(true);
    try {
      await cancel({ workspaceId, immediate: false });
      toast.success("Cancellation scheduled.");
    } catch (err) {
      toast.error(errorMessage(err, "Cancel failed."));
    } finally {
      setCancelling(false);
    }
  };

  const onResume = async () => {
    setResuming(true);
    try {
      await resume({ workspaceId });
      toast.success("Subscription resumed.");
    } catch (err) {
      toast.error(errorMessage(err, "Resume failed."));
    } finally {
      setResuming(false);
    }
  };

  const onPortal = async () => {
    setOpening(true);
    try {
      const { portalUrl } = await openPortal({ workspaceId, returnUrl });
      window.location.assign(portalUrl);
      // Redirect kicked off — but if the browser blocks it we still
      // want the button back. Clearing here is fine because navigation
      // will unmount us on success.
    } catch (err) {
      toast.error(errorMessage(err, "Portal failed."));
    } finally {
      setOpening(false);
    }
  };

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Current plan
          </p>
          <p className="mt-1 text-2xl font-semibold">{summary.planName}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {summary.status ? statusCopy(summary.status, summary) : "Free tier"}
          </p>
        </div>
        {summary.isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            {pendingCancel && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void onResume()}
                disabled={resuming}
              >
                {resuming ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RotateCcw className="size-4" />
                )}
                Undo cancellation
              </Button>
            )}
            {summary.snapSubscriptionId && !pendingCancel && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void onCancel()}
                disabled={cancelling}
              >
                {cancelling ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <X className="size-4" />
                )}
                Cancel
              </Button>
            )}
            {summary.hasSnapCustomer && (
              <Button
                size="sm"
                onClick={() => void onPortal()}
                disabled={opening}
              >
                {opening ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ExternalLink className="size-4" />
                )}
                Manage billing
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="mt-6">
        <div className="flex items-center justify-between text-xs font-medium">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Users2 className="size-3.5" /> Seats
          </span>
          <span
            className={cn(
              "tabular-nums",
              overCap ? "text-destructive" : "text-foreground",
            )}
          >
            {summary.seatsInUse} / {summary.seatLimit}
          </span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full transition-all",
              overCap
                ? "bg-destructive"
                : seatFraction > 0.8
                  ? "bg-amber-500"
                  : "bg-primary",
            )}
            style={{
              width: `${Math.min(100, Math.round(seatFraction * 100))}%`,
            }}
          />
        </div>
        {overCap && (
          <p className="mt-2 text-xs text-destructive">
            This workspace is over its seat cap — remove members or
            upgrade the plan to keep inviting.
          </p>
        )}
      </div>
    </section>
  );
}

function PlanPicker({
  currentPlanKey,
  workspaceId,
  seatsInUse,
  plans,
}: {
  currentPlanKey: string;
  workspaceId: Id<"workspaces">;
  seatsInUse: number;
  plans: TeamPlan[];
}) {
  const startCheckout = useAction(api.workspaceBilling.startCheckout);
  const switchToFree = useMutation(api.workspaceBilling.switchToFree);
  const [billingInterval, setBillingInterval] =
    useState<BillingInterval>("month");
  // Default seat count: at least the current membership, and if a
  // team plan is present start at its included seat count so admins
  // see the plan's headline pricing (not an under-bought total).
  // Review fix #22.
  const [seats, setSeats] = useState<number>(() => {
    const largestIncluded = plans.reduce(
      (max, p) => Math.max(max, p.includedSeats ?? 0),
      0,
    );
    return Math.max(seatsInUse, largestIncluded, 1);
  });
  const [busy, setBusy] = useState<string | null>(null);

  const returnUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/dashboard/workspace/billing`
      : "/dashboard/workspace/billing";

  const onChoose = async (planKey: string) => {
    if (planKey === currentPlanKey) return;
    setBusy(planKey);
    try {
      if (planKey === "free") {
        await switchToFree({ workspaceId });
        toast.success("Downgraded to Free.");
        setBusy(null);
        return;
      }
      const { checkoutUrl } = await startCheckout({
        workspaceId,
        planKey,
        interval: billingInterval,
        seats,
        successUrl: `${returnUrl}?success=1`,
        cancelUrl: `${returnUrl}?cancelled=1`,
      });
      window.location.assign(checkoutUrl);
      // If assign fails silently, clear the busy state on
      // visibilitychange so a returning user isn't stuck spinning.
    } catch (err) {
      toast.error(errorMessage(err, "Change failed."));
      setBusy(null);
    }
  };

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-foreground">
            Change plan
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Team plans include a base seat count. Extra seats are billed
            per-seat where the plan supports it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div
            className="inline-flex rounded-full border border-border p-1"
            role="tablist"
            aria-label="Billing interval"
          >
            {(["month", "year"] as BillingInterval[]).map((i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={billingInterval === i}
                onClick={() => setBillingInterval(i)}
                className={cn(
                  "rounded-full px-3 py-0.5 text-xs font-medium capitalize transition",
                  billingInterval === i
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {i}ly
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs">
            <span>Seats</span>
            <Input
              type="number"
              value={Number.isFinite(seats) ? seats : ""}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                // Sanitize NaN / negative / decimal input from the
                // Number input (empty string → NaN, "1.5" → 1). Review
                // fix #38.
                if (!Number.isFinite(parsed)) {
                  setSeats(1);
                  return;
                }
                setSeats(Math.max(1, Math.min(500, Math.floor(parsed))));
              }}
              min={1}
              max={500}
              className="h-8 w-20 text-sm"
              aria-label="Seat count for checkout"
            />
          </label>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {/* Explicit Free tier card — required for downgrade path.
             `teamPlans` filters to isTeamPlan:true so Free never
             appears in the query result. Review fix #25. */}
        <FreePlanCard
          isCurrent={currentPlanKey === "free"}
          busy={busy === "free"}
          onChoose={() => void onChoose("free")}
        />
        {plans.length === 0 ? (
          <p className="col-span-full rounded-md border border-dashed border-border bg-background p-4 text-xs italic text-muted-foreground">
            No team plans configured. Ask an admin to flag a plan in{" "}
            <code>/admin/subscriptions</code> with{" "}
            <code>isTeamPlan: true</code>.
          </p>
        ) : (
          plans.map((p) => (
            <PaidPlanCard
              key={p._id}
              plan={p}
              seats={seats}
              billingInterval={billingInterval}
              isCurrent={currentPlanKey === p.key}
              busy={busy === p.key}
              onChoose={() => void onChoose(p.key)}
            />
          ))
        )}
      </div>
    </section>
  );
}

function FreePlanCard({
  isCurrent,
  busy,
  onChoose,
}: {
  isCurrent: boolean;
  busy: boolean;
  onChoose: () => void;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border p-4",
        isCurrent
          ? "border-primary/50 bg-primary/5"
          : "border-border bg-background",
      )}
    >
      <p className="text-sm font-semibold">Free</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Default seat cap (5). No SNAP subscription.
      </p>
      <p className="mt-3 text-lg font-semibold tabular-nums">
        $0
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          / forever
        </span>
      </p>
      <Button
        className="mt-4 w-full"
        variant={isCurrent ? "outline" : "default"}
        onClick={onChoose}
        disabled={isCurrent || busy}
      >
        {busy && <Loader2 className="size-4 animate-spin" />}
        {isCurrent ? (
          <>
            <Check className="size-4" /> Current plan
          </>
        ) : (
          <>Downgrade to Free</>
        )}
      </Button>
    </div>
  );
}

function PaidPlanCard({
  plan,
  seats,
  billingInterval,
  isCurrent,
  busy,
  onChoose,
}: {
  plan: TeamPlan;
  seats: number;
  billingInterval: BillingInterval;
  isCurrent: boolean;
  busy: boolean;
  onChoose: () => void;
}) {
  const base =
    billingInterval === "month"
      ? plan.priceMonthlyCents
      : plan.priceYearlyCents;
  const perSeat =
    billingInterval === "month"
      ? plan.perSeatMonthlyCents
      : plan.perSeatYearlyCents;
  const included = plan.includedSeats ?? 0;
  const extra = Math.max(0, seats - included);
  const total = (base ?? 0) + extra * (perSeat ?? 0);
  const disabled = isCurrent || busy || (!plan.hasPaidCheckout && total <= 0);
  return (
    <div
      className={cn(
        "rounded-xl border p-4",
        isCurrent
          ? "border-primary/50 bg-primary/5"
          : "border-border bg-background",
      )}
    >
      <p className="text-sm font-semibold">{plan.displayName}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {plan.includedSeats
          ? `Includes ${plan.includedSeats} seat${plan.includedSeats === 1 ? "" : "s"}`
          : "Per-seat pricing"}
        {perSeat ? ` · ${formatUsdCents(perSeat)} / extra seat` : ""}
      </p>
      <p className="mt-3 text-lg font-semibold tabular-nums">
        {total > 0 ? formatUsdCents(total) : "Free"}
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          / {billingInterval}
        </span>
      </p>
      {extra > 0 && (base ?? 0) > 0 && perSeat && (
        <p className="mt-1 text-[11px] text-muted-foreground">
          {formatUsdCents(base ?? 0)} base + {extra} extra ×{" "}
          {formatUsdCents(perSeat)}
        </p>
      )}
      <Button
        className="mt-4 w-full"
        variant={isCurrent ? "outline" : "default"}
        onClick={onChoose}
        disabled={disabled}
      >
        {busy && <Loader2 className="size-4 animate-spin" />}
        {isCurrent ? (
          <>
            <Check className="size-4" /> Current plan
          </>
        ) : (
          <>Choose {plan.displayName}</>
        )}
      </Button>
    </div>
  );
}

function InvoicesTable({ invoices }: { invoices: WorkspaceInvoice[] }) {
  return (
    <section className="mt-8 rounded-2xl border border-border bg-card">
      <div className="flex items-center gap-2 border-b border-border px-5 py-3">
        <ReceiptText className="size-4 text-primary" />
        <p className="text-sm font-semibold">Invoices</p>
      </div>
      {invoices.length === 0 ? (
        <p className="p-6 text-center text-xs italic text-muted-foreground">
          No invoices yet — checkout will populate this table.
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <th className="px-4 py-2 text-left">Date</th>
              <th className="px-4 py-2 text-left">Status</th>
              <th className="px-4 py-2 text-right">Amount</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {invoices.map((inv) => {
              const date = inv.paidAt ?? inv.updatedAt;
              return (
                <tr key={inv._id}>
                  <td className="px-4 py-2 tabular-nums text-muted-foreground">
                    {formatDate(date)}
                  </td>
                  <td className="px-4 py-2 capitalize">{inv.status}</td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatUsdCents(inv.amountCents)}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {inv.hostedUrl ? (
                      <a
                        href={inv.hostedUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`View invoice from ${formatDate(date)}`}
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      >
                        View <ExternalLink className="size-3" />
                      </a>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="mt-8 rounded-2xl border border-dashed border-border bg-background p-10 text-center">
      <Building2 className="mx-auto size-8 text-muted-foreground" />
      <p className="mt-4 font-semibold">{title}</p>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    </div>
  );
}

function Loading() {
  return (
    <div
      aria-busy
      className="mt-8 flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" /> Loading workspace billing…
    </div>
  );
}

function statusCopy(
  status: NonNullable<WorkspaceSummary["status"]>,
  summary: WorkspaceSummary,
): string {
  const end = summary.currentPeriodEnd
    ? formatDate(summary.currentPeriodEnd)
    : null;
  if (summary.cancelAtPeriodEnd && end) return `Cancels on ${end}`;
  switch (status) {
    case "active":
      return end ? `Renews on ${end}` : "Active";
    case "trialing":
      return summary.trialEndsAt
        ? `Trial ends ${formatDate(summary.trialEndsAt)}`
        : "Trial";
    case "past_due":
      return "Payment past due — check the customer portal";
    case "canceled":
      return "Canceled";
    default:
      return status;
  }
}
