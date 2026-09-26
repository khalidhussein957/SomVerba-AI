"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

type UserSummary = {
  _id: Id<"users">;
  name: string | null;
  email: string | null;
  planKey: string;
  smallCountThisMonth: number;
  largeCountThisMonth: number;
};

export default function AdminUsersPage() {
  const users = useQuery(api.admin.listUsers, {});
  const plans = useQuery(api.admin.listPlans);
  const setPlan = useMutation(api.admin.setUserPlan);
  const resetUsage = useMutation(api.admin.resetUserMonthlyUsage);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Users
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Manage users
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Reassign plans, reset monthly usage, and inspect who&apos;s active.
        </p>
      </div>

      {(users === undefined || plans === undefined) && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading users…
        </div>
      )}

      {users && plans && (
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
                      toast.success(
                        `Moved ${u.email ?? u.name ?? "user"} to ${planKey}.`,
                      );
                    } catch (err) {
                      toast.error(
                        errorMessage(err, "Failed."),
                      );
                    }
                  }}
                  resetUsage={async () => {
                    try {
                      await resetUsage({ userId: u._id });
                      toast.success("Monthly usage reset.");
                    } catch (err) {
                      toast.error(
                        errorMessage(err, "Failed."),
                      );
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
      )}
    </div>
  );
}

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
        <Button variant="outline" size="sm" onClick={() => void resetUsage()}>
          <RotateCcw className="size-3.5" /> Reset
        </Button>
      </td>
    </tr>
  );
}
