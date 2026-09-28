"use client";

import { api } from "@convex/_generated/api";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Check,
  Coins,
  ExternalLink,
  Loader2,
  ReceiptText,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { UsageCard } from "@/components/dashboard/usage-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatUsdCents } from "@/lib/format";
import { takePendingPlan } from "@/lib/pending-plan";
import { cn, errorMessage } from "@/lib/utils";

/**
 * Subscription surface. Renders:
 *   - current-plan summary card (plan name, status, next renewal or
 *     cancellation date)
 *   - existing AI-usage meter (unchanged from Phase 1)
 *   - monthly/yearly interval toggle
 *   - plan grid with per-plan CTA (Current plan / Upgrade / Downgrade)
 *   - invoice history table
 *   - "Manage billing" link that opens a SNAP portal session
 */

type Interval = "month" | "year";

export default function SubscriptionPage() {
  const current = useQuery(api.billing.mySubscription);
  const plans = useQuery(api.billing.publicPlans);
  const invoices = useQuery(api.billing.myInvoices, { limit: 12 });

  const startCheckout = useAction(api.billing.startCheckout);
  const cancel = useAction(api.billing.cancel);
  const resume = useAction(api.billing.resume);
  const openPortal = useAction(api.billing.openPortal);
  const switchToFree = useMutation(api.billing.switchToFree);

  const searchParams = useSearchParams();
  const [interval, setInterval] = useState<Interval>("month");
  const [busyPlanKey, setBusyPlanKey] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [autoCheckoutRunning, setAutoCheckoutRunning] = useState(false);
  const autoCheckoutAttempted = useRef(false);

  const currentPlanKey = current?.planKey ?? "free";

  const returnUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/dashboard/subscription`
      : "/dashboard/subscription";

  // Post-auth handoff: if the caller arrived here from the landing
  // page (or auth flow) with a queued plan, launch its checkout as
  // soon as the current subscription state is loaded. Guarded so a
  // second render (or navigation back) doesn't retrigger. Skipped if
  // the user is already on the requested plan or if that plan is free.
  useEffect(() => {
    if (autoCheckoutAttempted.current) return;
    if (current === undefined) return; // wait for query
    const pending = takePendingPlan();
    const queryPlanKey = searchParams.get("checkout");
    const queryInterval = searchParams.get("interval");
    const planKey = pending?.planKey ?? queryPlanKey ?? null;
    const intervalWanted: Interval =
      pending?.interval ?? (queryInterval === "year" ? "year" : "month");
    if (planKey === null || planKey === "free") return;
    if (current?.planKey === planKey) return; // already on it
    autoCheckoutAttempted.current = true;
    // Kick checkout directly with the wanted interval; skip
    // setInterval (would trip react-hooks/set-state-in-effect and is
    // only cosmetic since the user is about to be redirected out).
    // `autoCheckoutRunning` renders a full-page splash so the user
    // isn't shown the plan grid for the split-second before the
    // redirect fires.
    void (async () => {
      setBusyPlanKey(planKey);
      setAutoCheckoutRunning(true);
      try {
        const { checkoutUrl } = await startCheckout({
          planKey,
          interval: intervalWanted,
          successUrl: `${returnUrl}?success=1`,
          cancelUrl: `${returnUrl}?cancelled=1`,
        });
        window.location.assign(checkoutUrl);
      } catch (err) {
        toast.error(errorMessage(err, "Checkout failed."));
        setBusyPlanKey(null);
        setAutoCheckoutRunning(false);
      }
    })();
  }, [current, searchParams, startCheckout, returnUrl]);

  const onSelect = async (planKey: string) => {
    if (planKey === currentPlanKey) return;
    if (planKey === "free") {
      if (current?.snapSubscriptionId) {
        toast.error(
          "Cancel your paid plan first — you'll drop to Free at period end.",
        );
        return;
      }
      try {
        await switchToFree({});
        toast.success("You're on the Free plan.");
      } catch (err) {
        toast.error(errorMessage(err, "Failed."));
      }
      return;
    }
    setBusyPlanKey(planKey);
    try {
      const { checkoutUrl } = await startCheckout({
        planKey,
        interval,
        successUrl: `${returnUrl}?success=1`,
        cancelUrl: `${returnUrl}?cancelled=1`,
      });
      window.location.assign(checkoutUrl);
    } catch (err) {
      toast.error(errorMessage(err, "Checkout failed."));
      setBusyPlanKey(null);
    }
  };

  const onCancelConfirmed = async () => {
    setCancelling(true);
    try {
      await cancel({});
      toast.success("Subscription will end at the current period.");
      setCancelDialogOpen(false);
    } catch (err) {
      toast.error(errorMessage(err, "Cancel failed."));
    } finally {
      setCancelling(false);
    }
  };

  const onResume = async () => {
    setResuming(true);
    try {
      await resume({});
      toast.success("Subscription resumed.");
    } catch (err) {
      toast.error(errorMessage(err, "Resume failed."));
    } finally {
      setResuming(false);
    }
  };

  const onOpenPortal = async () => {
    setOpeningPortal(true);
    try {
      const { portalUrl } = await openPortal({ returnUrl });
      window.location.assign(portalUrl);
    } catch (err) {
      toast.error(errorMessage(err, "Portal failed."));
      setOpeningPortal(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Subscription
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Plans & billing
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Choose the plan that fits your workflow. Change or cancel any time —
          billing runs through SNAP.
        </p>
      </div>

      <UsageCard />

      <CreditsCard />

      {current !== undefined && current !== null && (
        <CurrentPlanCard
          current={current}
          onCancel={() => setCancelDialogOpen(true)}
          onResume={onResume}
          onOpenPortal={onOpenPortal}
          cancelling={cancelling}
          resuming={resuming}
          openingPortal={openingPortal}
        />
      )}

      <div className="flex items-center gap-2 rounded-full border border-border bg-card p-1 text-xs font-semibold">
        {(["month", "year"] as const).map((i) => (
          <button
            key={i}
            type="button"
            onClick={() => setInterval(i)}
            className={cn(
              "rounded-full px-3 py-1.5 transition",
              interval === i
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {i === "month" ? "Monthly" : "Yearly (save ~17%)"}
          </button>
        ))}
      </div>

      {plans === undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading plans…
        </div>
      )}

      {plans && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans
            .slice()
            // Hide plans that aren't payable yet (no SNAP price id
            // configured). Free is always shown; the caller's current
            // plan is always shown so they can see their tier even if
            // the admin later removes its price id.
            .filter(
              (p) =>
                p.key === "free" ||
                p.hasPaidCheckout ||
                p.key === currentPlanKey,
            )
            .sort((a, b) => (a.priceMonthlyCents ?? 0) - (b.priceMonthlyCents ?? 0))
            .map((p) => (
              <PlanCard
                key={p._id}
                planKey={p.key}
                displayName={p.displayName}
                interval={interval}
                priceMonthlyCents={p.priceMonthlyCents}
                priceYearlyCents={p.priceYearlyCents}
                monthlyQuotaSmall={p.monthlyQuotaSmall}
                monthlyQuotaLarge={p.monthlyQuotaLarge}
                maxDocuments={p.maxDocuments}
                maxFileStorageMb={p.maxFileStorageMb}
                monthlyResearchQueries={p.monthlyResearchQueries}
                hasPaidCheckout={p.hasPaidCheckout}
                current={p.key === currentPlanKey}
                busy={busyPlanKey === p.key}
                onSelect={() => onSelect(p.key)}
              />
            ))}
        </div>
      )}

      <InvoiceTable rows={invoices ?? []} />

      {cancelDialogOpen && current !== undefined && current !== null && (
        <CancelDialog
          planName={current.planName}
          currentPeriodEnd={current.currentPeriodEnd}
          busy={cancelling}
          onCancel={() => setCancelDialogOpen(false)}
          onConfirm={onCancelConfirmed}
        />
      )}

      {autoCheckoutRunning && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background/90 backdrop-blur-sm">
          <Loader2 className="size-8 animate-spin text-primary" />
          <p className="mt-4 text-sm font-semibold">
            Redirecting to secure checkout…
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Powered by SNAP payments
          </p>
        </div>
      )}
    </div>
  );
}

const CREDIT_REASON_LABELS = {
  purchase: "Bought",
  spend: "Used",
  refund: "Refunded",
} as const;

function CreditsCard() {
  const mine = useQuery(api.credits.myBalance);
  const packs = useQuery(api.credits.packs);
  const costs = useQuery(api.credits.costs);
  const buyPack = useAction(api.credits.buyPack);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const onBuy = async (packKey: string) => {
    setBusyKey(packKey);
    try {
      const { checkoutUrl } = await buyPack({ packKey });
      window.location.assign(checkoutUrl);
    } catch (err) {
      toast.error(errorMessage(err, "Checkout failed."));
      setBusyKey(null);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Coins className="size-4" /> AI credits
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Used when your monthly allowance runs out. They don&apos;t
            expire. Costs vary by feature.
          </p>
          {costs && (
            <details className="mt-1 text-xs">
              <summary className="cursor-pointer text-primary">
                See costs
              </summary>
              <p className="mt-2 text-muted-foreground">
                Premium (long text) actions cost {costs.largeTierMultiplier}×.
              </p>
              <ul className="mt-1 grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
                {costs.features.map((f) => (
                  <li key={f.feature} className="flex justify-between gap-3">
                    <span className="text-muted-foreground">{f.name}</span>
                    <span className="font-mono">{f.cost}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <p className="text-2xl font-semibold tracking-tight">
          {mine ? mine.balance.toLocaleString() : "—"}
          <span className="ml-1 text-sm font-medium text-muted-foreground">
            credits
          </span>
        </p>
      </div>

      {packs && packs.length > 0 && (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {packs.map((p) => (
            <div
              key={p.key}
              className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2"
            >
              <div>
                <p className="text-sm font-semibold">
                  {p.credits.toLocaleString()} credits
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatUsdCents(p.priceCents, { maximumFractionDigits: 2 })}
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => onBuy(p.key)}
                disabled={busyKey !== null}
              >
                {busyKey === p.key && <Loader2 className="size-4 animate-spin" />}
                Buy
              </Button>
            </div>
          ))}
        </div>
      )}

      {mine && mine.recent.length > 0 && (
        <ul className="mt-4 grid gap-1 text-xs">
          {mine.recent.map((r) => (
            <li key={r._id} className="flex justify-between gap-3">
              <span className="text-muted-foreground">
                {formatDate(r.createdAt)} · {CREDIT_REASON_LABELS[r.reason]}
              </span>
              <span className="font-mono font-semibold">
                {r.delta > 0 ? `+${r.delta}` : r.delta}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CancelDialog({
  planName,
  currentPeriodEnd,
  busy,
  onCancel,
  onConfirm,
}: {
  planName: string;
  currentPeriodEnd: number | undefined;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState("");
  const matches = typed.trim().toUpperCase() === "CANCEL";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-sub-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl">
        <p id="cancel-sub-title" className="text-lg font-semibold">
          Cancel {planName}?
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          Your subscription will end at the current period
          {currentPeriodEnd ? ` (${formatDate(currentPeriodEnd)})` : ""}.
          You&apos;ll keep all Pro features until then and can resume any
          time before then.
        </p>
        <p className="mt-4 text-xs font-semibold text-foreground">
          Type <span className="rounded bg-muted px-1 py-0.5 font-mono">CANCEL</span> to confirm:
        </p>
        <Input
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className="mt-2"
          placeholder="CANCEL"
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Keep subscription
          </Button>
          <Button
            variant="destructive"
            disabled={!matches || busy}
            onClick={onConfirm}
          >
            {busy && <Loader2 className="size-4 animate-spin" />}
            Cancel subscription
          </Button>
        </div>
      </div>
    </div>
  );
}

function CurrentPlanCard({
  current,
  onCancel,
  onResume,
  onOpenPortal,
  cancelling,
  resuming,
  openingPortal,
}: {
  current: {
    planName: string;
    planKey: string;
    status?:
      | "incomplete"
      | "incomplete_expired"
      | "trialing"
      | "active"
      | "past_due"
      | "canceled";
    interval?: "month" | "year";
    currentPeriodEnd?: number;
    cancelAtPeriodEnd?: boolean;
    snapSubscriptionId?: string;
    hasSnapCustomer: boolean;
    latestInvoiceUrl?: string;
  };
  onCancel: () => void;
  onResume: () => void;
  onOpenPortal: () => void;
  cancelling: boolean;
  resuming: boolean;
  openingPortal: boolean;
}) {
  const isPaid = Boolean(current.snapSubscriptionId);
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Current plan
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight">
            {current.planName}
            {current.interval && (
              <span className="ml-2 text-sm font-medium text-muted-foreground">
                · billed {current.interval}ly
              </span>
            )}
          </p>
          {current.status && current.status !== "active" && (
            <p className="mt-1 text-xs font-medium text-destructive">
              Status: {current.status}
            </p>
          )}
          {current.status === "active" && current.cancelAtPeriodEnd && (
            <p className="mt-1 text-xs font-medium text-destructive">
              Cancels {formatDate(current.currentPeriodEnd)}
            </p>
          )}
          {current.status === "active" && !current.cancelAtPeriodEnd &&
            current.currentPeriodEnd && (
              <p className="mt-1 text-xs text-muted-foreground">
                Renews {formatDate(current.currentPeriodEnd)}
              </p>
            )}
        </div>
        <div className="flex flex-wrap gap-2">
          {isPaid && current.hasSnapCustomer && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenPortal}
              disabled={openingPortal}
            >
              {openingPortal ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ExternalLink className="size-4" />
              )}
              Manage billing
            </Button>
          )}
          {isPaid && current.cancelAtPeriodEnd && (
            <Button size="sm" onClick={onResume} disabled={resuming}>
              {resuming ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RotateCcw className="size-4" />
              )}
              Resume
            </Button>
          )}
          {isPaid && !current.cancelAtPeriodEnd && (
            <Button
              variant="outline"
              size="sm"
              onClick={onCancel}
              disabled={cancelling}
              className="text-destructive"
            >
              {cancelling ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <X className="size-4" />
              )}
              Cancel
            </Button>
          )}
        </div>
      </div>
      {current.status === "incomplete" && current.latestInvoiceUrl && (
        <a
          href={current.latestInvoiceUrl}
          className="mt-4 inline-flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/10"
        >
          Pay first invoice <ExternalLink className="size-3.5" />
        </a>
      )}
    </div>
  );
}

function PlanCard({
  planKey,
  displayName,
  interval,
  priceMonthlyCents,
  priceYearlyCents,
  monthlyQuotaSmall,
  monthlyQuotaLarge,
  maxDocuments,
  maxFileStorageMb,
  monthlyResearchQueries,
  hasPaidCheckout,
  current,
  busy,
  onSelect,
}: {
  planKey: string;
  displayName: string;
  interval: Interval;
  priceMonthlyCents?: number;
  priceYearlyCents?: number;
  monthlyQuotaSmall: number;
  monthlyQuotaLarge: number;
  maxDocuments?: number;
  maxFileStorageMb?: number;
  monthlyResearchQueries?: number;
  hasPaidCheckout: boolean;
  current: boolean;
  busy: boolean;
  onSelect: () => void;
}) {
  const priceCents =
    interval === "month" ? priceMonthlyCents : priceYearlyCents;
  const isFree = planKey === "free";
  const features = [
    monthlyQuotaSmall > 0 && `${monthlyQuotaSmall.toLocaleString()} standard AI actions/mo`,
    monthlyQuotaLarge > 0 && `${monthlyQuotaLarge.toLocaleString()} premium AI actions/mo`,
    maxDocuments !== undefined ? `${maxDocuments} documents` : "Unlimited documents",
    maxFileStorageMb !== undefined
      ? `${maxFileStorageMb} MB file storage`
      : "Unlimited file storage",
    monthlyResearchQueries !== undefined
      ? `${monthlyResearchQueries} research searches/mo`
      : "Unlimited research searches",
  ].filter(Boolean) as string[];
  return (
    <div
      className={cn(
        "flex flex-col rounded-2xl border p-5",
        current
          ? "border-primary bg-primary/5"
          : "border-border bg-card",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-mono uppercase tracking-[0.14em] text-muted-foreground">
            {planKey}
          </p>
          <p className="mt-1 text-xl font-semibold tracking-tight">
            {displayName}
          </p>
        </div>
        {current && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
            <Sparkles className="size-3" /> Current
          </span>
        )}
      </div>
      <p className="mt-4 text-3xl font-semibold tracking-tight">
        {isFree
          ? "Free"
          : priceCents === undefined || priceCents === 0
            ? "—"
            : formatUsdCents(priceCents)}
        {!isFree && priceCents !== undefined && priceCents > 0 && (
          <span className="ml-1 text-sm font-medium text-muted-foreground">
            /{interval}
          </span>
        )}
      </p>
      <ul className="mt-4 grid flex-1 gap-2 text-xs text-foreground">
        {features.map((f) => (
          <li key={f} className="flex items-start gap-2">
            <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <Button
        className="mt-5"
        onClick={onSelect}
        disabled={current || busy || (!isFree && !hasPaidCheckout)}
        variant={current ? "outline" : "default"}
      >
        {busy && <Loader2 className="size-4 animate-spin" />}
        {current ? "Current plan" : isFree ? "Switch to Free" : "Upgrade"}
      </Button>
    </div>
  );
}

function InvoiceTable({
  rows,
}: {
  rows: {
    _id: string;
    _creationTime: number;
    amountCents: number;
    currency: string;
    status: "draft" | "open" | "paid" | "void" | "payment_failed";
    hostedUrl?: string;
    paidAt?: number;
    dueAt?: number;
    updatedAt: number;
  }[];
}) {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <ReceiptText className="size-4" /> Invoices
      </p>
      <ul className="mt-4 grid gap-2">
        {rows.map((r) => (
          <li
            key={r._id}
            className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2 text-xs"
          >
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                {formatDate(r._creationTime)} · {r.status}
              </p>
              <p className="mt-0.5 font-semibold">
                {formatUsdCents(r.amountCents)} {r.currency}
              </p>
            </div>
            {r.hostedUrl && (
              <a
                href={r.hostedUrl}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 font-semibold text-foreground hover:bg-muted"
              >
                Open <ExternalLink className="size-3" />
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
