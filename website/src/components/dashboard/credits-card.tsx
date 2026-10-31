'use client';

import {useUiText} from "@/i18n/use-ui-text";
import {useState} from 'react';
import {useQuery,useMutation} from '@tanstack/react-query';
import {request} from '@/lib/postgres/client';
import {usePostgresSession} from '@/lib/postgres/session';
export function CreditsCard({workspaceId,canBuy=true}:{workspaceId?:string;canBuy?:boolean}){
  const ui = useUiText();

 const user=usePostgresSession().data?.user.id;
 const [order,setOrder]=useState<{key:string;id:string}|null>(null);
 const query=useQuery({queryKey:['postgres',user,'credits',workspaceId],enabled:!!user,queryFn:()=>request<{balance:number;packs:{key:string;credits:number;priceCents:number}[];ledger:{delta:number;reason:string;createdAt:string}[];costs:{feature:string;cost:number}[];largeTierMultiplier:number}>(`billing/credits${workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:''}`),refetchInterval:5000});
 const buy=useMutation({mutationFn:(input:{key:string;id:string})=>request<{url:string}>('billing/credits-checkout',{requestId:input.id,packKey:input.key,...(workspaceId?{workspaceId}:{})}),onSuccess:result=>window.location.assign(result.url)});
 return <section className="space-y-3 rounded-xl border p-5"><h2 className="text-xl font-semibold">{workspaceId?ui("Workspace AI credits"):ui("AI credits")}</h2><p>{ui("Credits do not expire. They are used after the monthly allowance and do not unlock features outside your plan.")}</p><p className="text-2xl">{query.data?.balance.toLocaleString()??'…'}{ui(" credits")}</p>{query.error&&<p role="alert">{query.error.message}</p>}{buy.error&&<p role="alert">{buy.error.message}</p>}
 {canBuy&&<div className="flex flex-wrap gap-3">{query.data?.packs.map(pack=><button className="rounded border p-3" key={pack.key} disabled={buy.isPending} onClick={()=>{const input=order?.key===pack.key?order:{key:pack.key,id:crypto.randomUUID()};setOrder(input);buy.mutate(input);}}>{ui("Buy ")}{pack.credits}{ui(" credits · $")}{(pack.priceCents/100).toFixed(2)}</button>)}</div>}
 <details><summary>{ui("Credit costs")}</summary><p>{ui("Standard actions cost one credit by default; claim detection costs two, evidence and project actions cost three. Premium actions cost ")}{query.data?.largeTierMultiplier??3}{ui("×. Administrator overrides:")}</p><ul>{query.data?.costs.map(cost=><li key={cost.feature}>{cost.feature}: {cost.cost}</li>)}</ul></details>
 <ul>{query.data?.ledger.map((entry,index)=><li key={index} className="flex justify-between"><span>{new Date(entry.createdAt).toLocaleDateString()} · {entry.reason}</span><span>{entry.delta>0?'+':''}{entry.delta}</span></li>)}</ul>
 </section>;
}
