"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction, useQuery } from "convex/react";
import { Coins, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatDate, formatUsdCents } from "@/lib/format";
import { errorMessage } from "@/lib/utils";

const CREDIT_REASON_LABELS = {
  purchase: "Bought",
  spend: "Used",
  refund: "Refunded",
} as const;

/**
 * Prepaid AI credits: the caller's own account, or (with `workspaceId`)
 * a Team workspace's, which only its admins (`canBuy`) top up.
 */
export function CreditsCard({
  workspaceId,
  canBuy = true,
}: {
  workspaceId?: Id<"workspaces">;
  canBuy?: boolean;
}) {
  const mine = useQuery(api.credits.myBalance, workspaceId ? "skip" : {});
  const team = useQuery(
    api.credits.workspaceBalance,
    workspaceId ? { workspaceId } : "skip",
  );
  const account = workspaceId ? team : mine;
  const packs = useQuery(api.credits.packs);
  const costs = useQuery(api.credits.costs);
  const buyPack = useAction(api.credits.buyPack);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const onBuy = async (packKey: string) => {
    setBusyKey(packKey);
    try {
      const { checkoutUrl } = await buyPack({ packKey, workspaceId });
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
            <Coins className="size-4" />
            {workspaceId ? "AI credits (workspace)" : "AI credits"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {workspaceId
              ? "Members' AI actions in this workspace use these once their monthly allowance runs out. "
              : "Used when your monthly allowance runs out. "}
            They don&apos;t expire. Costs vary by feature.
          </p>
          {workspaceId && team?.isTeam === false && (
            <p className="mt-1 text-xs text-muted-foreground">
              Workspace credits need a Team plan.
            </p>
          )}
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
          {account ? account.balance.toLocaleString() : "—"}
          <span className="ml-1 text-sm font-medium text-muted-foreground">
            credits
          </span>
        </p>
      </div>

      {canBuy && team?.isTeam !== false && packs && packs.length > 0 && (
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

      {account && account.recent.length > 0 && (
        <ul className="mt-4 grid gap-1 text-xs">
          {account.recent.map((r) => (
            <li key={r._id} className="flex justify-between gap-3">
              <span className="text-muted-foreground">
                {formatDate(r.createdAt)} · {CREDIT_REASON_LABELS[r.reason]}
                {"actorName" in r && r.actorName ? ` · ${r.actorName}` : ""}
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
