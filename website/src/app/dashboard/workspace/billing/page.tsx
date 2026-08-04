"use client";

import { api } from "@convex/_generated/api";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatUsdCents } from "@/lib/format";
import { cn } from "@/lib/utils";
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

type Interval = "month" | "year";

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
  summary: NonNullable<
    ReturnType<typeof useQuery<typeof api.workspaceBilling.forWorkspace>>
  >;
  workspaceId: string;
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
      await cancel({
        workspaceId: workspaceId as never,
        immediate: false,
      });
      toast.success("Cancellation scheduled.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Cancel failed.");
    } finally {
      setCancelling(false);
    }
  };

  const onResume = async () => {
    setResuming(true);
    try {
      await resume({ workspaceId: workspaceId as never });
      toast.success("Subscription resumed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Resume failed.");
    } finally {
      setResuming(false);
    }
  };

  const onPortal = async () => {
    setOpening(true);
    try {
      const { portalUrl } = await openPortal({
        workspaceId: workspaceId as never,
        returnUrl,
      });
      window.location.assign(portalUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Portal failed.");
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
            {summary.snapSubscriptionId && summary.cancelAtPeriodEnd && (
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
                Resume
              </Button>
            )}
            {summary.snapSubscriptionId && !summary.cancelAtPeriodEnd && (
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
              <Button size="sm" onClick={() => void onPortal()} disabled={opening}>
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
  workspaceId: string;
  seatsInUse: number;
  plans: NonNullable<
    ReturnType<typeof useQuery<typeof api.workspaceBilling.teamPlans>>
  >;
}) {
  const startCheckout = useAction(api.workspaceBilling.startCheckout);
  const switchToFree = useMutation(api.workspaceBilling.switchToFree);
  const [interval, setInterval] = useState<Interval>("month");
  // Seat count defaults to max(seatsInUse, cheapest-included). Users
  // scale up before checkout so we don't lock them into an initial
  // seat count that's already under their current membership.
  const [seats, setSeats] = useState<number>(Math.max(seatsInUse, 1));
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
        await switchToFree({ workspaceId: workspaceId as never });
        toast.success("Downgraded to Free.");
        return;
      }
      const { checkoutUrl } = await startCheckout({
        workspaceId: workspaceId as never,
        planKey,
        interval,
        seats,
        successUrl: `${returnUrl}?success=1`,
        cancelUrl: `${returnUrl}?cancelled=1`,
      });
      window.location.assign(checkoutUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Change failed.");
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
          <div className="inline-flex rounded-full border border-border p-1">
            {(["month", "year"] as Interval[]).map((i) => (
              <button
                key={i}
                type="button"
                onClick={() => setInterval(i)}
                className={cn(
                  "rounded-full px-3 py-0.5 text-xs font-medium capitalize transition",
                  interval === i
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {i}ly
              </button>
            ))}
          </div>
          <Label className="flex items-center gap-2 text-xs">
            Seats
            <Input
              type="number"
              value={seats}
              onChange={(e) => setSeats(Math.max(1, Number(e.target.value)))}
              min={1}
              max={500}
              className="h-8 w-20 text-sm"
            />
          </Label>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {plans.length === 0 ? (
          <p className="col-span-full rounded-md border border-dashed border-border bg-background p-4 text-xs italic text-muted-foreground">
            No team plans configured. Ask an admin to flag a plan in{" "}
            <code>/admin/subscriptions</code> with{" "}
            <code>isTeamPlan: true</code>.
          </p>
        ) : (
          plans.map((p) => {
            const base =
              interval === "month" ? p.priceMonthlyCents : p.priceYearlyCents;
            const perSeat =
              interval === "month"
                ? p.perSeatMonthlyCents
                : p.perSeatYearlyCents;
            const included = p.includedSeats ?? seats;
            const extra = Math.max(0, seats - included);
            const total = (base ?? 0) + extra * (perSeat ?? 0);
            const isCurrent = currentPlanKey === p.key;
            return (
              <div
                key={p._id}
                className={cn(
                  "rounded-xl border p-4",
                  isCurrent
                    ? "border-primary/50 bg-primary/5"
                    : "border-border bg-background",
                )}
              >
                <p className="text-sm font-semibold">{p.displayName}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {p.includedSeats
                    ? `Includes ${p.includedSeats} seat${p.includedSeats === 1 ? "" : "s"}`
                    : "No included seats"}
                  {perSeat
                    ? ` · ${formatUsdCents(perSeat)} / extra seat`
                    : ""}
                </p>
                <p className="mt-3 text-lg font-semibold tabular-nums">
                  {base ? formatUsdCents(total) : "Free"}
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    / {interval}
                  </span>
                </p>
                <Button
                  className="mt-4 w-full"
                  variant={isCurrent ? "outline" : "default"}
                  onClick={() => void onChoose(p.key)}
                  disabled={
                    isCurrent ||
                    busy === p.key ||
                    (!p.hasPaidCheckout && p.key !== "free")
                  }
                >
                  {busy === p.key && (
                    <Loader2 className="size-4 animate-spin" />
                  )}
                  {isCurrent ? (
                    <>
                      <Check className="size-4" /> Current plan
                    </>
                  ) : (
                    <>Choose {p.displayName}</>
                  )}
                </Button>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

function InvoicesTable({
  invoices,
}: {
  invoices: NonNullable<
    ReturnType<typeof useQuery<typeof api.workspaceBilling.invoicesFor>>
  >;
}) {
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
            {invoices.map((inv) => (
              <tr key={inv._id}>
                <td className="px-4 py-2 tabular-nums text-muted-foreground">
                  {formatDate(inv.paidAt ?? inv.updatedAt)}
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
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    >
                      View <ExternalLink className="size-3" />
                    </a>
                  ) : null}
                </td>
              </tr>
            ))}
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
    <div className="mt-8 flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" /> Loading workspace billing…
    </div>
  );
}

function statusCopy(
  status: NonNullable<
    NonNullable<
      ReturnType<typeof useQuery<typeof api.workspaceBilling.forWorkspace>>
    >["status"]
  >,
  summary: NonNullable<
    ReturnType<typeof useQuery<typeof api.workspaceBilling.forWorkspace>>
  >,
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
