"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { Loader2, Mail, Phone, User } from "lucide-react";

export default function SettingsPage() {
  const user = useQuery(api.users.currentUser);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Settings
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Your account
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Basic profile info. Editable fields coming in a follow-up.
        </p>
      </div>

      {user === undefined ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading…
        </div>
      ) : (
        <dl className="grid gap-3 rounded-2xl border border-border bg-card p-6 sm:grid-cols-3">
          <Field icon={User} label="Name" value={user?.name ?? "—"} />
          <Field icon={Mail} label="Email" value={user?.email ?? "—"} />
          <Field icon={Phone} label="Phone" value={user?.phone ?? "—"} />
        </dl>
      )}
    </div>
  );
}

function Field({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs uppercase tracking-[0.14em] text-muted-foreground">
        <Icon className="size-3.5" /> {label}
      </dt>
      <dd className="mt-1.5 text-sm font-medium text-foreground">{value}</dd>
    </div>
  );
}
