'use client';
import {useUiText} from '@/i18n/use-ui-text';
import {useLocale} from 'next-intl';
import {useState} from 'react';
import {useQuery,useMutation} from '@tanstack/react-query';
import {request} from '@/lib/postgres/client';
import {usePostgresSession} from '@/lib/postgres/session';
import {Button} from '@/components/ui/button';

const reasons:Record<string,string>={purchase:'Credit purchase',wallet_purchase:'Wallet credit purchase',spend:'AI action',refund:'Refund'};
export function CreditsCard({workspaceId,canBuy=true}:{workspaceId?:string;canBuy?:boolean}) {
  const ui=useUiText(),locale=useLocale();
  const user=usePostgresSession().data?.user.id;
  const [order,setOrder]=useState<{key:string;id:string}|null>(null);
  const query=useQuery({queryKey:['postgres',user,'credits',workspaceId],enabled:!!user,queryFn:()=>request<{balance:number;packs:{key:string;credits:number;priceCents:number}[];ledger:{delta:number;reason:string;createdAt:string}[];costs:{feature:string;cost:number}[];largeTierMultiplier:number}>(`billing/credits${workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:''}`),refetchInterval:15000});
  const buy=useMutation({mutationFn:(input:{key:string;id:string})=>request<{url:string}>('billing/credits-checkout',{requestId:input.id,packKey:input.key,...(workspaceId?{workspaceId}:{})}),onSuccess:result=>window.location.assign(result.url)});
  return <section className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6">
    <h2 className="text-xl font-semibold">{ui(workspaceId?'Workspace AI credits':'AI credits')}</h2>
    <p className="max-w-prose text-sm text-muted-foreground">{ui('Credits do not expire. They are used after the monthly allowance and do not unlock features outside your plan.')}</p>
    {query.isPending&&<p role="status">{ui('Loading credits…')}</p>}
    {query.error&&<div role="alert"><p>{query.error.message}</p><Button variant="outline" onClick={()=>void query.refetch()}>{ui('Try again')}</Button></div>}
    {query.data&&!query.error&&<>
      <p className="text-2xl font-semibold tabular-nums">{query.data.balance.toLocaleString(locale)}{ui(' credits')}</p>
      {buy.error&&<p role="alert">{buy.error.message}</p>}
      {canBuy&&<div className="flex flex-wrap gap-3">{query.data.packs.map(pack=><Button className="h-auto min-h-11 whitespace-normal" variant="outline" key={pack.key} disabled={buy.isPending} onClick={()=>{const input=order?.key===pack.key?order:{key:pack.key,id:crypto.randomUUID()};setOrder(input);buy.mutate(input);}}>{ui('Buy ')}{pack.credits.toLocaleString(locale)}{ui(' credits')} · {new Intl.NumberFormat(locale,{style:'currency',currency:'USD'}).format(pack.priceCents/100)}</Button>)}</div>}
      <details><summary className="flex min-h-11 cursor-pointer items-center font-medium">{ui('Credit costs')}</summary><p className="max-w-prose text-sm">{ui('Standard actions cost one credit by default; claim detection costs two, evidence and project actions cost three. Premium actions cost ')}{query.data.largeTierMultiplier}{ui(' times the standard cost.')}</p>
        {query.data.costs.length>0&&<><p className="mt-3 text-sm font-medium">{ui('Configured action costs')}</p><ul className="mt-2 space-y-1 text-sm">{query.data.costs.map(cost=><li className="break-words" key={cost.feature}>{ui(cost.feature.replaceAll('_',' '))}: {cost.cost}</li>)}</ul></>}
      </details>
      <h3 className="border-t pt-4 font-semibold">{ui('Credit activity')}</h3>
      {query.data.ledger.length===0?<p className="text-sm text-muted-foreground">{ui('No credit activity yet.')}</p>:<ul className="divide-y">{query.data.ledger.map((entry,index)=><li key={index} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"><div className="min-w-0"><p className="break-words">{ui(reasons[entry.reason]??'Credit adjustment')}</p><time className="text-muted-foreground" dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleDateString(locale)}</time></div><span className="shrink-0 font-medium tabular-nums">{entry.delta>0?'+':''}{entry.delta.toLocaleString(locale)}</span></li>)}</ul>}
    </>}
  </section>;
}
