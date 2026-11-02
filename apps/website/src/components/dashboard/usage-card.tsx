"use client";


import {useUiText} from "@/i18n/use-ui-text";
import {request} from "@/lib/postgres/client";
import {usePostgresSession} from "@/lib/postgres/session";
import {useQuery} from "@tanstack/react-query";
import { Gauge } from "lucide-react";


/**
 * Compact "this month" usage summary for the dashboard. Reads
 * users.myUsage which returns plan + limits + counters in one call.
 */
export function UsageCard({workspaceId}:{workspaceId?:string}={}) {
  const ui = useUiText();

  const user=usePostgresSession().data?.user.id;
  const {data:usage,error}=useQuery({queryKey:['postgres',user,'usage',workspaceId],enabled:!!user,queryFn:()=>request<{planName:string;smallCount:number;largeCount:number;smallQuota:number;largeQuota:number;maxInputChars:number}>(`billing/usage${workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:''}`),refetchInterval:5000});
  if(error)return <p role="alert">{error.message}</p>;
  if (usage === undefined) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Usage")}</p>
        <div className="mt-4 h-16 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }
  if (usage === null) return null;

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("This month")}</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight">
            {usage.planName}{ui(" plan")}</p>
        </div>
        <span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
          <Gauge className="size-5" />
        </span>
      </div>

      <div className="mt-6 space-y-4">
        <Meter
          label={ui("Standard AI actions")}
          used={usage.smallCount}
          quota={usage.smallQuota}
        />
        <Meter
          label={ui("Premium AI actions")}
          used={usage.largeCount}
          quota={usage.largeQuota}
          disabledLabel="Not on your plan"
        />
      </div>

      <p className="mt-6 text-[11px] text-muted-foreground">
        {ui("Resets on the 1st of next month. Longest allowed request:")}{" "}
        <span className="font-semibold text-foreground">
          {usage.maxInputChars.toLocaleString()}
        </span>{" "}
        {ui("characters.")}</p>
    </div>
  );
}

function Meter({
  label,
  used,
  quota,
  disabledLabel,
}: {
  label: string;
  used: number;
  quota: number;
  disabledLabel?: string;
}) {
  const ui = useUiText();

  if (quota === 0) {
    return (
      <div>
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-foreground">{ui(label)}</span>
          <span className="text-xs text-muted-foreground">
            {disabledLabel ?? "Disabled"}
          </span>
        </div>
        <div className="mt-2 h-2 rounded-full bg-muted" />
      </div>
    );
  }
  const pct = Math.min(100, Math.round((used / quota) * 100));
  const nearLimit = pct >= 80;
  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-foreground">{ui(label)}</span>
        <span className="tabular-nums text-xs text-muted-foreground">
          {used} / {quota}
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={
            nearLimit
              ? "h-full rounded-full bg-destructive transition-all"
              : "h-full rounded-full bg-primary transition-all"
          }
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
