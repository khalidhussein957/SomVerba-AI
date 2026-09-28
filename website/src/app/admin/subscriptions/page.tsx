"use client";

import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import {
  AI_FEATURES,
  REWRITE_INTENTS,
} from "@convex/ai/intents";
import { useMutation, useQuery } from "convex/react";
import { Check, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatUsdCents } from "@/lib/format";
import { errorMessage } from "@/lib/utils";

export default function AdminSubscriptionsPage() {
  const plans = useQuery(api.admin.listPlans);
  const subscribers = useQuery(api.admin.listSubscribers);
  const revenue = useQuery(api.admin.revenueSummary);
  const events = useQuery(api.admin.recentBillingEvents);
  const seed = useMutation(api.admin.seedPlans);
  const sync = useMutation(api.admin.syncPlanIntents);

  const syncIntents = async () => {
    if (
      !window.confirm(
        "Reset every plan's allowed actions to the defaults in code? Quotas, prices and models are kept; unsaved edits on changed plans are discarded.",
      )
    )
      return;
    try {
      const changes = (await sync({})).filter(
        (c) => c.added.length || c.removed.length,
      );
      toast.success(
        changes.length === 0
          ? "All plans already match the code."
          : changes
              .map(
                (c) =>
                  `${c.key}: ${[
                    ...c.added.map((i) => `+${i}`),
                    ...c.removed.map((i) => `-${i}`),
                  ].join(" ")}`,
              )
              .join("; "),
      );
    } catch (err) {
      toast.error(errorMessage(err, "Sync failed."));
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Subscriptions
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Plans, pricing & revenue
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Adjust quotas, model routing, prices, and SNAP price ids. Track paying
          subscribers and monthly revenue.
        </p>
      </div>

      {revenue !== undefined && (
        <div className="grid gap-3 sm:grid-cols-4">
          <RevenueCard
            label="This month"
            value={formatUsdCents(revenue.thisMonthCents)}
          />
          <RevenueCard
            label="Last month"
            value={formatUsdCents(revenue.lastMonthCents)}
          />
          <RevenueCard
            label="MRR (est.)"
            value={formatUsdCents(revenue.monthlyRecurringRevenueCents)}
          />
          <RevenueCard
            label="Active subscribers"
            value={revenue.activeSubscribers.toLocaleString()}
          />
        </div>
      )}

      {subscribers && subscribers.length > 0 && (
        <SubscribersTable rows={subscribers} />
      )}

      {events && events.length > 0 && <EventsTable rows={events} />}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Plan configuration</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Quotas, models, pricing, and SNAP price bindings. Changes take effect
            on the next request.
          </p>
        </div>
        {plans && plans.length > 0 && (
          <Button variant="outline" size="sm" onClick={syncIntents}>
            Sync actions from code
          </Button>
        )}
      </div>

      {plans === undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading plans…
        </div>
      )}

      {plans && plans.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-muted p-6">
          <p className="font-semibold text-foreground">No plans yet.</p>
          <Button
            className="mt-4"
            onClick={async () => {
              try {
                const res = await seed({});
                toast.success(`Seeded ${res.inserted} plan(s).`);
              } catch (err) {
                toast.error(errorMessage(err, "Seed failed."));
              }
            }}
          >
            Seed defaults
          </Button>
        </div>
      )}

      {/* Keyed on intents too: PlanRow copies props into local state, so a
          sync would otherwise leave stale chips that a later Save reverts. */}
      {plans?.map((plan) => (
        <PlanRow
          key={`${plan._id}:${plan.allowedIntents.join(",")}`}
          plan={plan}
        />
      ))}

      <CreditPacksSection />
    </div>
  );
}

function CreditPacksSection() {
  const packs = useQuery(api.admin.listCreditPacks);
  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Credit packs</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Prepaid AI credits any user can buy. Used after the plan&apos;s
          monthly allowance runs out, at each feature&apos;s cost below.
        </p>
      </div>
      {packs?.map((p) => (
        <CreditPackRow key={`${p.key}:${p.priceCents}:${p.active}`} pack={p} />
      ))}
      <CreditCostsSection />
    </div>
  );
}

function CreditCostsSection() {
  const costs = useQuery(api.credits.costs);
  if (!costs) return null;
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-sm font-semibold">Credits per action</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Premium (long text) actions cost {costs.largeTierMultiplier}× this.
        Saves when you leave a field.
      </p>
      <div className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {costs.features.map((f) => (
          <CreditCostField key={`${f.feature}:${f.cost}`} {...f} />
        ))}
      </div>
    </div>
  );
}

function CreditCostField({
  feature,
  name,
  cost,
}: {
  feature: string;
  name: string;
  cost: number;
}) {
  const update = useMutation(api.admin.updateCreditCost);
  const [value, setValue] = useState(String(cost));
  const save = async () => {
    if (value.trim() === "" || Number(value) === cost) {
      setValue(String(cost));
      return;
    }
    try {
      await update({ feature, cost: Number(value) });
      toast.success(`${name}: ${value} credits.`);
    } catch (err) {
      toast.error(errorMessage(err, "Save failed."));
      setValue(String(cost));
    }
  };
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{name}</span>
      <Input
        type="number"
        min={0}
        max={1000}
        step={1}
        className="h-8 w-20"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
      />
    </label>
  );
}

function CreditPackRow({
  pack,
}: {
  pack: { key: string; credits: number; priceCents: number; active: boolean };
}) {
  const update = useMutation(api.admin.updateCreditPack);
  const [price, setPrice] = useState((pack.priceCents / 100).toFixed(2));
  const [active, setActive] = useState(pack.active);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await update({
        key: pack.key,
        priceCents: Math.round(Number(price) * 100),
        active,
      });
      toast.success(`Saved ${pack.credits} credits pack.`);
    } catch (err) {
      toast.error(errorMessage(err, "Save failed."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-4 rounded-2xl border border-border bg-card p-4">
      <p className="w-32 font-semibold">
        {pack.credits.toLocaleString()} credits
      </p>
      <div className="w-32">
        <PlanField label="Price (USD)" value={price} onChange={setPrice} />
      </div>
      <label className="flex items-center gap-2 pb-2 text-sm">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        Active
      </label>
      <Button size="sm" onClick={save} disabled={saving}>
        {saving && <Loader2 className="size-4 animate-spin" />}
        Save
      </Button>
    </div>
  );
}

function RevenueCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold tracking-tight">{value}</p>
    </div>
  );
}

function SubscribersTable({
  rows,
}: {
  rows: {
    _id: string;
    email: string | null;
    planKey: string;
    status?: string;
    interval?: "month" | "year";
    currentPeriodEnd?: number;
    cancelAtPeriodEnd?: boolean;
    since: number;
  }[];
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="border-b border-border px-4 py-3">
        <p className="text-sm font-semibold">Paying subscribers</p>
      </div>
      <table className="w-full text-xs">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>
            <Th>Email</Th>
            <Th>Plan</Th>
            <Th>Status</Th>
            <Th>Interval</Th>
            <Th>Renews</Th>
            <Th>Started</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r._id} className="border-t border-border">
              <Td className="font-mono">{r.email ?? "—"}</Td>
              <Td className="font-semibold">{r.planKey}</Td>
              <Td>
                <span
                  className={
                    r.status === "active" || r.status === "trialing"
                      ? "rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary"
                      : r.status === "past_due"
                        ? "rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive"
                        : "rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground"
                  }
                >
                  {r.status ?? "—"}
                  {r.cancelAtPeriodEnd ? " · cancelling" : ""}
                </span>
              </Td>
              <Td>{r.interval ?? "—"}</Td>
              <Td>
                {r.currentPeriodEnd
                  ? new Date(r.currentPeriodEnd).toLocaleDateString()
                  : "—"}
              </Td>
              <Td>{new Date(r.since).toLocaleDateString()}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EventsTable({
  rows,
}: {
  rows: {
    _id: string;
    _creationTime: number;
    type: string;
    livemode: boolean;
    processedAt?: number;
    errorMessage?: string;
    ignoredReason?: string;
    email: string | null;
  }[];
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="border-b border-border px-4 py-3">
        <p className="text-sm font-semibold">Recent SNAP webhook events</p>
      </div>
      <table className="w-full text-xs">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>
            <Th>Received</Th>
            <Th>Type</Th>
            <Th>Mode</Th>
            <Th>Email</Th>
            <Th>Status</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r._id} className="border-t border-border">
              <Td>{new Date(r._creationTime).toLocaleString()}</Td>
              <Td className="font-mono">{r.type}</Td>
              <Td>
                <span
                  className={
                    r.livemode
                      ? "rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary"
                      : "rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground"
                  }
                >
                  {r.livemode ? "live" : "test"}
                </span>
              </Td>
              <Td className="font-mono">{r.email ?? "—"}</Td>
              <Td className={r.errorMessage ? "text-destructive" : ""}>
                {r.errorMessage ??
                  (r.ignoredReason && `ignored: ${r.ignoredReason}`) ??
                  (r.processedAt ? "processed" : "queued")}
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return (
    <th className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.14em]">
      {children}
    </th>
  );
}

function Td({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <td className={`px-4 py-2 ${className ?? ""}`}>{children}</td>;
}

function optStr(n: number | undefined): string {
  return n === undefined ? "" : String(n);
}

function parseNullableNumber(s: string): number | null | undefined {
  const trimmed = s.trim();
  if (trimmed.length === 0) return null;
  const n = Number(trimmed);
  if (Number.isNaN(n)) return undefined;
  return n;
}

function parseNullableString(s: string): string | null {
  const trimmed = s.trim();
  return trimmed.length === 0 ? null : trimmed;
}

// Per-feature model overrides, edited as one `feature = model` per line.
function formatFeatureModels(m: Record<string, string> | undefined): string {
  return Object.entries(m ?? {})
    .map(([feature, model]) => `${feature} = ${model}`)
    .join("\n");
}

function parseFeatureModels(s: string): Record<string, string> {
  return Object.fromEntries(
    s
      .split("\n")
      .map((line) => line.split("=").map((part) => part.trim()))
      .filter(([feature, model]) => feature && model),
  );
}

function PlanRow({ plan }: { plan: Doc<"plans"> }) {
  const update = useMutation(api.admin.updatePlan);
  const [saving, setSaving] = useState(false);

  const [displayName, setDisplayName] = useState(plan.displayName);
  const [monthlyQuotaSmall, setSmall] = useState(String(plan.monthlyQuotaSmall));
  const [monthlyQuotaLarge, setLarge] = useState(String(plan.monthlyQuotaLarge));
  const [maxInputChars, setMax] = useState(String(plan.maxInputChars));
  const [threshold, setThreshold] = useState(String(plan.smallThresholdChars));
  const [smallModel, setSmallModel] = useState(plan.smallModel);
  const [largeModel, setLargeModel] = useState(plan.largeModel);
  const [intents, setIntents] = useState<string[]>(plan.allowedIntents);
  const [featureModels, setFeatureModels] = useState(
    formatFeatureModels(plan.featureModels),
  );

  // Phase 7 resource + billing knobs.
  const [maxDocs, setMaxDocs] = useState(optStr(plan.maxDocuments));
  const [maxStorage, setMaxStorage] = useState(optStr(plan.maxFileStorageMb));
  const [researchCap, setResearchCap] = useState(
    optStr(plan.monthlyResearchQueries),
  );
  const [priceMonthly, setPriceMonthly] = useState(
    optStr(plan.priceMonthlyCents),
  );
  const [priceYearly, setPriceYearly] = useState(
    optStr(plan.priceYearlyCents),
  );
  const [snapIdMonthly, setSnapIdMonthly] = useState(
    plan.snapPriceIdMonthly ?? "",
  );
  const [snapIdYearly, setSnapIdYearly] = useState(
    plan.snapPriceIdYearly ?? "",
  );

  const dirty = useMemo(
    () =>
      displayName !== plan.displayName ||
      Number(monthlyQuotaSmall) !== plan.monthlyQuotaSmall ||
      Number(monthlyQuotaLarge) !== plan.monthlyQuotaLarge ||
      Number(maxInputChars) !== plan.maxInputChars ||
      Number(threshold) !== plan.smallThresholdChars ||
      smallModel !== plan.smallModel ||
      largeModel !== plan.largeModel ||
      intents.join(",") !== plan.allowedIntents.join(",") ||
      featureModels !== formatFeatureModels(plan.featureModels) ||
      maxDocs !== optStr(plan.maxDocuments) ||
      maxStorage !== optStr(plan.maxFileStorageMb) ||
      researchCap !== optStr(plan.monthlyResearchQueries) ||
      priceMonthly !== optStr(plan.priceMonthlyCents) ||
      priceYearly !== optStr(plan.priceYearlyCents) ||
      snapIdMonthly !== (plan.snapPriceIdMonthly ?? "") ||
      snapIdYearly !== (plan.snapPriceIdYearly ?? ""),
    [
      plan,
      displayName,
      monthlyQuotaSmall,
      monthlyQuotaLarge,
      maxInputChars,
      threshold,
      smallModel,
      largeModel,
      intents,
      featureModels,
      maxDocs,
      maxStorage,
      researchCap,
      priceMonthly,
      priceYearly,
      snapIdMonthly,
      snapIdYearly,
    ],
  );

  const save = async () => {
    setSaving(true);
    try {
      await update({
        planId: plan._id,
        patch: {
          displayName,
          monthlyQuotaSmall: Number(monthlyQuotaSmall),
          monthlyQuotaLarge: Number(monthlyQuotaLarge),
          maxInputChars: Number(maxInputChars),
          smallThresholdChars: Number(threshold),
          smallModel,
          largeModel,
          allowedIntents: intents,
          featureModels: parseFeatureModels(featureModels),
          maxDocuments: parseNullableNumber(maxDocs),
          maxFileStorageMb: parseNullableNumber(maxStorage),
          monthlyResearchQueries: parseNullableNumber(researchCap),
          priceMonthlyCents: parseNullableNumber(priceMonthly),
          priceYearlyCents: parseNullableNumber(priceYearly),
          snapPriceIdMonthly: parseNullableString(snapIdMonthly),
          snapPriceIdYearly: parseNullableString(snapIdYearly),
        },
      });
      toast.success(`${displayName} plan updated.`);
    } catch (err) {
      toast.error(errorMessage(err, "Update failed."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">
            {plan.key}
          </p>
          <h3 className="mt-1 text-xl font-semibold tracking-tight">
            {displayName}
          </h3>
        </div>
        <Button
          size="sm"
          onClick={save}
          disabled={!dirty || saving}
          className="min-w-28"
        >
          {saving && <Loader2 className="size-4 animate-spin" />}
          {saving ? "Saving" : dirty ? "Save changes" : "Saved"}
        </Button>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <PlanField
          label="Display name"
          value={displayName}
          onChange={setDisplayName}
          type="text"
        />
        <PlanField
          label="Small (fast) model"
          value={smallModel}
          onChange={setSmallModel}
          type="text"
          hint="e.g. gemini-3.1-flash-lite, claude-haiku-4-5-20251001, gpt-4o-mini"
        />
        <PlanField
          label="Large (premium) model"
          value={largeModel}
          onChange={setLargeModel}
          type="text"
          hint="e.g. gemini-3.8-flash, claude-sonnet-5, gpt-4o"
        />
        <PlanField
          label="Small threshold (chars)"
          value={threshold}
          onChange={setThreshold}
          hint="Requests ≤ this length go to the small model"
        />
        <PlanField
          label="Max input chars"
          value={maxInputChars}
          onChange={setMax}
          hint="Requests longer than this are rejected"
        />
        <PlanField
          label="Monthly small-action quota"
          value={monthlyQuotaSmall}
          onChange={setSmall}
        />
        <PlanField
          label="Monthly large-action quota"
          value={monthlyQuotaLarge}
          onChange={setLarge}
          hint="Set to 0 to disable the premium tier for this plan"
        />
        <PlanField
          label="Max documents"
          value={maxDocs}
          onChange={setMaxDocs}
          hint="Blank = unlimited"
        />
        <PlanField
          label="Max file storage (MB)"
          value={maxStorage}
          onChange={setMaxStorage}
          hint="Blank = unlimited"
        />
        <PlanField
          label="Monthly research searches"
          value={researchCap}
          onChange={setResearchCap}
          hint="Blank = unlimited"
        />
        <PlanField
          label="Monthly price (cents)"
          value={priceMonthly}
          onChange={setPriceMonthly}
          hint="1200 = $12/mo. Blank = free."
        />
        <PlanField
          label="Yearly price (cents)"
          value={priceYearly}
          onChange={setPriceYearly}
          hint="12000 = $120/yr. Blank = no yearly option."
        />
        <PlanField
          label="SNAP price id (monthly)"
          value={snapIdMonthly}
          onChange={setSnapIdMonthly}
          type="text"
          hint="From SNAP dashboard. Required for checkout."
        />
        <PlanField
          label="SNAP price id (yearly)"
          value={snapIdYearly}
          onChange={setSnapIdYearly}
          type="text"
          hint="From SNAP dashboard. Required for yearly checkout."
        />
      </div>

      <div className="mt-6">
        <Label>Allowed intents</Label>
        <div className="mt-3 flex flex-wrap gap-2">
          {REWRITE_INTENTS.map((intent) => {
            const on = intents.includes(intent);
            return (
              <button
                key={intent}
                type="button"
                onClick={() =>
                  setIntents((prev) =>
                    prev.includes(intent)
                      ? prev.filter((i) => i !== intent)
                      : [...prev, intent],
                  )
                }
                className={
                  on
                    ? "inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
                    : "inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted"
                }
              >
                {on && <Check className="size-3" />}
                {intent}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-6 grid gap-1.5">
        <Label htmlFor={`feature-models-${plan._id}`}>Per-feature models</Label>
        <textarea
          id={`feature-models-${plan._id}`}
          value={featureModels}
          onChange={(e) => setFeatureModels(e.target.value)}
          rows={4}
          spellCheck={false}
          placeholder={"grammar = gemini-3.1-flash-lite\nproject-review = gemini-3.8-flash"}
          className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm"
        />
        <p className="text-[11px] text-muted-foreground">
          One <code>feature = model</code> per line. Unlisted features use
          the small/large model by length. Features: {AI_FEATURES.join(", ")}.
        </p>
      </div>
    </div>
  );
}

function PlanField({
  label,
  value,
  onChange,
  hint,
  type = "number",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  type?: "text" | "number";
}) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}
