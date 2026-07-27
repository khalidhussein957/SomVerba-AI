"use client";

import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { Check, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ALL_INTENTS = [
  "improve",
  "rewrite",
  "fix",
  "shorten",
  "expand",
  "tone",
  "ask",
  "continue",
  "outline",
] as const;

export default function AdminSubscriptionsPage() {
  const plans = useQuery(api.admin.listPlans);
  const seed = useMutation(api.plans.seedDefaults);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Subscriptions
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Plans & pricing
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Adjust quotas, model routing, and allowed intents per plan. Changes
          take effect immediately.
        </p>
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
                toast.error(err instanceof Error ? err.message : "Seed failed.");
              }
            }}
          >
            Seed defaults
          </Button>
        </div>
      )}

      {plans?.map((plan) => <PlanRow key={plan._id} plan={plan} />)}
    </div>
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

  const dirty = useMemo(
    () =>
      displayName !== plan.displayName ||
      Number(monthlyQuotaSmall) !== plan.monthlyQuotaSmall ||
      Number(monthlyQuotaLarge) !== plan.monthlyQuotaLarge ||
      Number(maxInputChars) !== plan.maxInputChars ||
      Number(threshold) !== plan.smallThresholdChars ||
      smallModel !== plan.smallModel ||
      largeModel !== plan.largeModel ||
      intents.join(",") !== plan.allowedIntents.join(","),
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
        },
      });
      toast.success(`${displayName} plan updated.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed.");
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
          hint="e.g. gemini-2.5-flash, claude-haiku-4-5-20251001, gpt-4o-mini"
        />
        <PlanField
          label="Large (premium) model"
          value={largeModel}
          onChange={setLargeModel}
          type="text"
          hint="e.g. gemini-2.5-pro, claude-sonnet-4-5, gpt-4o"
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
      </div>

      <div className="mt-6">
        <Label>Allowed intents</Label>
        <div className="mt-3 flex flex-wrap gap-2">
          {ALL_INTENTS.map((intent) => {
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
