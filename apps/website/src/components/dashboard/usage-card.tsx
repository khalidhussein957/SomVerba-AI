'use client';
import {useUiText} from '@/i18n/use-ui-text';
import {useLocale} from 'next-intl';
import {request} from '@/lib/postgres/client';
import {usePostgresSession} from '@/lib/postgres/session';
import {useQuery} from '@tanstack/react-query';
import {Button} from '@/components/ui/button';

export type Usage={planKey:string;planName:string;smallCount:number;largeCount:number;smallQuota:number;largeQuota:number;maxInputChars:number;requestedWorkspaceId:string|null;effectiveWorkspaceId:string|null};
export function useUsage(workspaceId?:string) {
  const user=usePostgresSession().data?.user.id;
  return useQuery({queryKey:['postgres',user,'usage',workspaceId],enabled:!!user,queryFn:({signal})=>request<Usage>(`billing/usage${workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:''}`,undefined,signal),refetchInterval:15000});
}
export function UsageCard({workspaceId}:{workspaceId?:string}={}) {
  const ui=useUiText(),locale=useLocale();
  const query=useUsage(workspaceId),usage=query.data;
  if(query.error)return <div role="alert"><p>{query.error.message}</p><Button variant="outline" onClick={()=>void query.refetch()}>{ui('Try again')}</Button></div>;
  if(!usage)return <p role="status">{ui('Loading usage…')}</p>;
  return <section className="min-w-0 rounded-xl border bg-card p-4 sm:p-6">
    <h2 className="text-xl font-semibold">{ui('Monthly allowance')}</h2>
    <p className="mt-2 text-sm text-muted-foreground">{ui(usage.effectiveWorkspaceId?'Workspace account':'Personal account')} · {usage.planName}</p>
    <div className="mt-6 grid gap-6 sm:grid-cols-2">
      <Meter label={ui('Standard AI actions')} used={usage.smallCount} quota={usage.smallQuota}/>
      <Meter label={ui('Premium AI actions')} used={usage.largeCount} quota={usage.largeQuota}/>
    </div>
    <p className="mt-6 text-sm text-muted-foreground">{ui('Resets on the 1st of next month. Longest allowed request:')} {usage.maxInputChars.toLocaleString(locale)} {ui('characters.')}</p>
  </section>;
}
function Meter({label,used,quota}:{label:string;used:number;quota:number}) {
  const ui=useUiText(),locale=useLocale();
  return <div className="min-w-0 space-y-2">
    <h3 className="font-medium">{label}</h3>
    <p className="text-xl font-semibold tabular-nums">{quota>0?<>{Math.max(0,quota-used).toLocaleString(locale)} <span className="text-sm font-normal">{ui('remaining')}</span></>:ui('Not on your plan')}</p>
    <p className="text-sm tabular-nums text-muted-foreground">{used.toLocaleString(locale)} / {quota.toLocaleString(locale)} {ui('used')}</p>
    {quota>0&&<progress aria-label={label} max={quota} value={Math.min(quota,Math.max(0,used))} className="block h-2 w-full overflow-hidden rounded-full accent-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary"/>}
  </div>;
}
