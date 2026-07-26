"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import {
  BarChart3,
  Check,
  LayoutGrid,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Tab = "overview" | "plans" | "users";

const ALL_INTENTS = [
  "improve",
  "rewrite",
  "fix",
  "shorten",
  "expand",
  "tone",
  "ask",
] as const;

export default function AdminPage() {
  const isAdmin = useQuery(api.admin.isCurrentUserAdmin);
  const [tab, setTab] = useState<Tab>("overview");

  if (isAdmin === undefined) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Checking access…
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-8 text-center">
        <ShieldCheck className="mx-auto size-10 text-muted-foreground" />
        <h1 className="mt-6 text-2xl font-semibold">Admin only</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Your account isn&apos;t on the admin list. Ask an existing admin to
          add your email to <code>ADMIN_EMAILS</code> on the Convex deployment.
        </p>
      </div>
    );
  }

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
          Change plan quotas, reassign users, and monitor AI usage.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        <TabButton
          active={tab === "overview"}
          onClick={() => setTab("overview")}
          icon={BarChart3}
          label="Overview"
        />
        <TabButton
          active={tab === "plans"}
          onClick={() => setTab("plans")}
          icon={LayoutGrid}
          label="Plans"
        />
        <TabButton
          active={tab === "users"}
          onClick={() => setTab("users")}
          icon={Users}
          label="Users"
        />
      </div>

      {tab === "overview" && <OverviewPanel />}
      {tab === "plans" && <PlansPanel />}
      {tab === "users" && <UsersPanel />}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "inline-flex items-center gap-2 rounded-full bg-primary/10 px-4 py-2 text-sm font-semibold text-primary"
          : "inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
      }
    >
      <Icon className="size-4" />
      {label}
    </button>
  );
}

// ─── Overview ───────────────────────────────────────────────────────
function OverviewPanel() {
  const stats = useQuery(api.admin.getDashboardStats);
  const plans = useQuery(api.admin.listPlans);
  const seed = useMutation(api.plans.seedDefaults);

  const cards = [
    { label: "Total users", value: stats?.totalUsers ?? "—" },
    { label: "Plans configured", value: stats?.totalPlans ?? "—" },
    { label: "AI requests today", value: stats?.aiRequestsToday ?? "—" },
    { label: "Errors today", value: stats?.aiErrorsToday ?? "—" },
  ];

  return (
    <div className="space-y-6">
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
                  err instanceof Error ? err.message : "Seed failed.",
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

// ─── Plans ──────────────────────────────────────────────────────────
function PlansPanel() {
  const plans = useQuery(api.admin.listPlans);
  const seed = useMutation(api.plans.seedDefaults);

  return (
    <div className="space-y-4">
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
        <NumberField
          label="Display name"
          value={displayName}
          onChange={setDisplayName}
          type="text"
        />
        <NumberField
          label="Small (fast) model"
          value={smallModel}
          onChange={setSmallModel}
          type="text"
          hint="e.g. gemini-2.5-flash, claude-haiku-4-5-20251001, gpt-4o-mini"
        />
        <NumberField
          label="Large (premium) model"
          value={largeModel}
          onChange={setLargeModel}
          type="text"
          hint="e.g. gemini-2.5-pro, claude-sonnet-4-5, gpt-4o"
        />
        <NumberField
          label="Small threshold (chars)"
          value={threshold}
          onChange={setThreshold}
          hint="Requests ≤ this length go to the small model"
        />
        <NumberField
          label="Max input chars"
          value={maxInputChars}
          onChange={setMax}
          hint="Requests longer than this are rejected"
        />
        <NumberField
          label="Monthly small-action quota"
          value={monthlyQuotaSmall}
          onChange={setSmall}
        />
        <NumberField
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

function NumberField({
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
      {hint && (
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

// ─── Users ──────────────────────────────────────────────────────────
function UsersPanel() {
  const users = useQuery(api.admin.listUsers, {});
  const plans = useQuery(api.admin.listPlans);
  const setPlan = useMutation(api.admin.setUserPlan);
  const resetUsage = useMutation(api.admin.resetUserMonthlyUsage);

  if (users === undefined || plans === undefined) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading users…
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-[0.14em] text-muted-foreground">
          <tr>
            <th className="px-5 py-3 text-left">User</th>
            <th className="px-5 py-3 text-left">Plan</th>
            <th className="px-5 py-3 text-right">Small</th>
            <th className="px-5 py-3 text-right">Large</th>
            <th className="px-5 py-3 text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <UserRow
              key={u._id}
              user={u}
              plans={plans}
              setPlan={async (planKey) => {
                try {
                  await setPlan({ userId: u._id, planKey });
                  toast.success(`Moved ${u.email ?? u.name ?? "user"} to ${planKey}.`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Failed.");
                }
              }}
              resetUsage={async () => {
                try {
                  await resetUsage({ userId: u._id });
                  toast.success("Monthly usage reset.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Failed.");
                }
              }}
            />
          ))}
          {users.length === 0 && (
            <tr>
              <td
                colSpan={5}
                className="px-5 py-8 text-center text-sm text-muted-foreground"
              >
                No users yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

type UserSummary = {
  _id: Id<"users">;
  name: string | null;
  email: string | null;
  planKey: string;
  smallCountThisMonth: number;
  largeCountThisMonth: number;
};

function UserRow({
  user,
  plans,
  setPlan,
  resetUsage,
}: {
  user: UserSummary;
  plans: Doc<"plans">[];
  setPlan: (planKey: string) => Promise<void>;
  resetUsage: () => Promise<void>;
}) {
  return (
    <tr className="border-b border-border last:border-none">
      <td className="px-5 py-4">
        <p className="font-medium text-foreground">
          {user.name ?? "Unnamed"}
        </p>
        <p className="text-xs text-muted-foreground">
          {user.email ?? "no email"}
        </p>
      </td>
      <td className="px-5 py-4">
        <select
          value={user.planKey}
          onChange={(e) => void setPlan(e.target.value)}
          className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
        >
          {plans.map((p) => (
            <option key={p._id} value={p.key}>
              {p.displayName}
            </option>
          ))}
        </select>
      </td>
      <td className="px-5 py-4 text-right font-mono tabular-nums text-sm">
        {user.smallCountThisMonth}
      </td>
      <td className="px-5 py-4 text-right font-mono tabular-nums text-sm">
        {user.largeCountThisMonth}
      </td>
      <td className="px-5 py-4 text-right">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void resetUsage()}
        >
          <RotateCcw className="size-3.5" /> Reset
        </Button>
      </td>
    </tr>
  );
}
