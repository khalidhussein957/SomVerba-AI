"use client";


import {useUiText} from "@/i18n/use-ui-text";
import type {AccountProfile} from "@/server/postgres/account";
import {useAccountQuery,useAccountMutation} from "@/lib/postgres/account-client";
import {
  CalendarDays,
  CreditCard,
  FileText,
  Loader2,
  Mail,
  Phone,
  Save,
  Sparkles,
  User as UserIcon,
  Users,
} from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/format";
import { cn, errorMessage } from "@/lib/utils";

/**
 * User profile — one-page summary of who's signed in, what plan they
 * hold, and how much they've used. Name + phone are editable inline;
 * email is auth-managed and read-only. Everything else deep-links to
 * the surface where it can be changed (subscription, settings, etc.).
 */
export default function ProfilePage() {
  const ui = useUiText();

  const profile = useAccountQuery<AccountProfile>().data;

  if (profile === undefined) {
    return (
      <div className="mx-auto max-w-5xl">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />{ui(" Loading profile…")}</div>
      </div>
    );
  }

  if (profile === null) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-8 text-center">
        <p className="font-semibold">{ui("Not signed in")}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {ui("Sign in to see your profile.")}</p>
        <Link
          href="/auth/sign-in"
          className="mt-6 inline-flex text-sm font-semibold text-primary hover:underline"
        >
          {ui("Sign in →")}</Link>
      </div>
    );
  }

  const initial = (profile.name?.[0] ?? profile.email?.[0] ?? "?").toUpperCase();
  const displayName = profile.name ?? profile.email ?? "You";

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          {ui("Profile")}</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {displayName}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {ui("The name your workspace shows, the email your invoices go to, and the plan powering your AI actions.")}</p>
      </div>

      {/* Hero card */}
      <div className="rounded-2xl border border-border bg-card p-6">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar className="size-16">
            {profile.image && (
              <AvatarImage src={profile.image} alt={displayName} />
            )}
            <AvatarFallback className="text-2xl">{initial}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xl font-semibold tracking-tight">
              {displayName}
            </p>
            {profile.email && (
              <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                <Mail className="size-3.5" />
                {profile.email}
              </p>
            )}
          </div>
          <PlanBadge
            planName={profile.planName}
            planKey={profile.planKey}
            status={profile.subscriptionStatus}
          />
        </div>
        {profile.cancelAtPeriodEnd && profile.currentPeriodEnd && (
          <p className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {ui("Subscription cancels on ")}{formatDate(profile.currentPeriodEnd)}{ui(". Resume any time before then to keep your plan.")}</p>
        )}
      </div>

      {/* Stat cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          icon={FileText}
          label={ui("Documents")}
          value={profile.documentCount.toLocaleString()}
        />
        <StatCard
          icon={Users}
          label={ui("Workspaces")}
          value={profile.workspaceCount.toLocaleString()}
        />
        <StatCard
          icon={Sparkles}
          label={ui("Lifetime AI actions")}
          value={profile.totalAiRequests.toLocaleString()}
        />
      </div>

      {/* Editable identity */}
      <ProfileForm
        key={profile._id}
        initial={{ name: profile.name, phone: profile.phone }}
      />

      {/* Read-only footer */}
      <div className="grid gap-3 sm:grid-cols-2">
        <ReadOnlyCard
          icon={CalendarDays}
          label={ui("Joined")}
          value={formatDate(profile._creationTime)}
        />
        <ReadOnlyCard
          icon={CreditCard}
          label={ui("Current plan")}
          value={profile.planName}
          action={
            <Link
              href="/dashboard/subscription"
              className="text-xs font-semibold text-primary hover:underline"
            >
              {ui("Manage →")}</Link>
          }
        />
      </div>
    </div>
  );
}

function PlanBadge({
  planName,
  planKey,
  status,
}: {
  planName: string;
  planKey: string;
  status: string | undefined;
}) {
  const tone =
    status === "past_due" || status === "incomplete"
      ? "destructive"
      : planKey === "free"
        ? "muted"
        : "primary";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold",
        tone === "primary" && "bg-primary/10 text-primary",
        tone === "destructive" && "bg-destructive/10 text-destructive",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      <Sparkles className="size-3.5" />
      {planName}
      {status && status !== "active" && (
        <span className="ml-1 text-[10px] font-normal uppercase tracking-[0.14em] opacity-75">
          · {status}
        </span>
      )}
    </span>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold tracking-tight">{value}</p>
    </div>
  );
}

function ReadOnlyCard({
  icon: Icon,
  label,
  value,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          <Icon className="size-3.5" />
          {label}
        </p>
        <p className="mt-1 truncate text-sm font-medium">{value}</p>
      </div>
      {action}
    </div>
  );
}

function ProfileForm({
  initial,
}: {
  initial: { name: string | null; phone: string | null };
}) {
  const ui = useUiText();

  const update = useAccountMutation().mutateAsync;
  const [name, setName] = useState(initial.name ?? "");
  const [phone, setPhone] = useState(initial.phone ?? "");
  const [saving, setSaving] = useState(false);

  const dirty =
    (name.trim() || null) !== (initial.name ?? null) ||
    (phone.trim() || null) !== (initial.phone ?? null);

  const onSave = async () => {
    setSaving(true);
    try {
      await update({
        name: name.trim().length === 0 ? null : name,
        phone: phone.trim().length === 0 ? null : phone,
      });
      toast.success("Profile updated.");
    } catch (err) {
      toast.error(errorMessage(err, "Update failed."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <div className="flex items-center gap-2">
        <UserIcon className="size-4 text-primary" />
        <h2 className="text-lg font-semibold">{ui("Identity")}</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {ui("The name your workspace displays and the phone number tied to your account. Email is managed by your sign-in provider.")}</p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="name">{ui("Full name")}</Label>
          <Input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={ui("Your name")}
            maxLength={80}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="phone">
            <Phone className="mr-1 inline size-3.5" />
            {ui("Phone")}</Label>
          <Input
            id="phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+1 555 000 0000"
            maxLength={20}
          />
          <p className="text-[11px] text-muted-foreground">
            {ui("Used for account recovery. Blank to remove.")}</p>
        </div>
      </div>
      <div className="mt-4 flex justify-end">
        <Button onClick={() => void onSave()} disabled={!dirty || saving}>
          {saving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Save className="size-4" />
          )}
          {ui("Save changes")}</Button>
      </div>
    </section>
  );
}
