'use client';

import {useUiText} from "@/i18n/use-ui-text";
import {useEffect,useState} from 'react';
import {takePendingPlan,type PendingPlan} from '@/lib/pending-plan';
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {request} from '@/lib/postgres/client';
import {usePostgresSession} from '@/lib/postgres/session';
import type {Plan} from '@/server/postgres/entitlements';
import {WalletBilling} from './wallet-billing';
import {CreditsCard} from './credits-card';
import {UsageCard} from './usage-card';
type Summary={planKey:string;planName:string;status:string|null;interval:string|null;cancelAtPeriodEnd:boolean;currentPeriodEnd?:number;hasSnapCustomer:boolean;seatCount:number;credits:number};
type Invoice={id:string;amountCents:number;currency:string;status:string;hostedUrl:string|null;paidAt:string|null;updatedAt:string};
export function BillingPanel({workspaceId,canManage=true,initialPlan=null}:{workspaceId?:string;canManage?:boolean;initialPlan?:PendingPlan|null}){
  const ui = useUiText();

  const user=usePostgresSession().data?.user.id;const cache=useQueryClient();const key=['postgres',user,'billing',workspaceId??'personal'];const suffix=workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:'';
  const [walletPlan,setWalletPlan]=useState<{planKey:string;interval:'month'|'year'}|undefined>(initialPlan??undefined);
  const [interval,setInterval]=useState<'month'|'year'>(initialPlan?.interval??'month');const [seats,setSeats]=useState(3);const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
  useEffect(()=>{if(!workspaceId)takePendingPlan();},[workspaceId]);
  const summary=useQuery({queryKey:[...key,'status'],queryFn:()=>request<Summary>(`billing/status${suffix}`),enabled:!!user,refetchInterval:3000});
  const plans=useQuery({queryKey:['public-plans'],queryFn:()=>request<(Plan&{hasPaidCheckout:boolean;walletCheckout?:boolean;hasMonthlyCheckout?:boolean;hasYearlyCheckout?:boolean})[]>('billing/plans')});
  const invoices=useQuery({queryKey:[...key,'invoices'],queryFn:()=>request<Invoice[]>(`billing/invoices${suffix}`),enabled:!!user&&canManage});
  const action=useMutation({mutationFn:({path,body}:{path:string;body?:Record<string,unknown>})=>request<{url?:string}>(`billing/${path}`,{...body,...(workspaceId?{workspaceId}:{})}),onSuccess:result=>{setRequestId(crypto.randomUUID());if(result.url)window.location.assign(result.url);void cache.invalidateQueries({queryKey:['postgres',user]});}});
  return <section className="space-y-6 [&_button]:rounded [&_button]:border [&_button]:px-3 [&_button]:py-2 [&_button:disabled]:opacity-50">
    <h1 className="text-3xl font-semibold">{workspaceId?ui("Workspace billing"):ui("Subscription")}</h1>
    {initialPlan&&<p role="status">{ui("Review your selected ")}{plans.data?.find(plan=>plan.key===initialPlan.planKey)?.displayName??initialPlan.planKey}{ui(" plan and ")}{interval==='year'?ui("annual"):ui("monthly")}{ui(" billing below. Choose a plan to continue to checkout. No payment starts automatically.")}</p>}
    {[summary.error,plans.error,invoices.error,action.error].filter(Boolean).map((error,i)=><p key={i} role="alert">{error!.message}</p>)}
    {summary.data&&<div className="rounded-xl border p-5"><h2>{summary.data.planKey==='free'?ui("Choose a paid plan"):summary.data.planName+' plan'}</h2><p>{summary.data.status??(summary.data.planKey==='free'?'No active paid plan':'Administrator-granted access')}{summary.data.currentPeriodEnd?` · Current period ends ${new Date(summary.data.currentPeriodEnd).toLocaleDateString()}`:''}</p>{summary.data.status==='prepaid'&&<p>{ui("Prepaid access expires automatically. Renew using a wallet below; no automatic payment is scheduled.")}</p>}{summary.data.cancelAtPeriodEnd&&summary.data.status!=='prepaid'&&<p>{ui("Cancellation is scheduled for the end of this billing period.")}</p>}{canManage&&<div className="flex gap-2">{summary.data.hasSnapCustomer&&<button disabled={action.isPending} onClick={()=>action.mutate({path:'portal'})}>{ui("Manage billing")}</button>}{summary.data.status&&summary.data.status!=='prepaid'&&<button disabled={action.isPending} onClick={()=>action.mutate({path:summary.data!.cancelAtPeriodEnd?'resume':'cancel'})}>{summary.data.cancelAtPeriodEnd?ui("Resume subscription"):ui("Cancel at period end")}</button>}</div>}</div>}
    <UsageCard workspaceId={workspaceId}/>
    {canManage&&<><div className="flex gap-4"><label>{ui("Billing interval ")}<select value={interval} onChange={e=>{setInterval(e.target.value as 'month'|'year');setRequestId(crypto.randomUUID());}}><option value="month">{ui("Monthly")}</option><option value="year">{ui("Yearly")}</option></select></label>{workspaceId&&<label>{ui("Seats ")}<input aria-label={ui("Seats")} type="number" min={1} max={10000} value={seats} onChange={e=>{setSeats(Number(e.target.value));setRequestId(crypto.randomUUID());}}/></label>}{workspaceId&&summary.data?.planKey==="team"&&summary.data.status!=="prepaid"&&<button disabled={action.isPending} onClick={()=>action.mutate({path:"seats",body:{seatCount:seats}})}>{ui("Update seats")}</button>}</div>
      <div className="grid gap-4 md:grid-cols-3">{plans.data?.filter(plan=>workspaceId?plan.key==='team':plan.key!=='team'&&plan.key!=='free').map(plan=><article key={plan.key} className="space-y-3 rounded-xl border p-5"><h2>{plan.displayName}</h2><p>{new Intl.NumberFormat('en',{style:'currency',currency:'USD'}).format((interval==='month'?plan.priceMonthlyCents??0:plan.priceYearlyCents??0)/100)} / {interval}</p><p>{plan.monthlyQuotaSmall}{ui(" standard and ")}{plan.monthlyQuotaLarge}{ui(" premium AI actions per month")}</p><p>{plan.maxDocuments??'Unlimited'}{ui(" documents · ")}{plan.maxFileStorageMb??'Unlimited'}{ui(" MB storage")}</p><button disabled={action.isPending||summary.data?.planKey===plan.key||(plan.key!=='free'&&!(interval==='month'?(plan.hasMonthlyCheckout??plan.hasPaidCheckout):(plan.hasYearlyCheckout??plan.hasPaidCheckout)))} onClick={()=>{if(plan.key!=='free'&&plan.walletCheckout&&!summary.data?.hasSnapCustomer){setWalletPlan({planKey:plan.key,interval});document.getElementById('wallet-payments')?.scrollIntoView();return;}action.mutate(plan.key==='free'?{path:'free'}:{path:'checkout',body:{requestId,planKey:plan.key,interval,...(workspaceId?{seatCount:seats}:{})}})}}>{summary.data?.planKey===plan.key?ui("Current plan"):plan.key!=='free'&&!(interval==='month'?(plan.hasMonthlyCheckout??plan.hasPaidCheckout):(plan.hasYearlyCheckout??plan.hasPaidCheckout))?ui("Checkout not configured"):`Choose ${plan.displayName}`}</button></article>)}</div></>}
    {canManage&&<WalletBilling workspaceId={workspaceId} selectedPlan={walletPlan}/>}
    <CreditsCard workspaceId={workspaceId} canBuy={canManage&&(!!summary.data?.hasSnapCustomer||!plans.data?.some(plan=>plan.walletCheckout))}/>
    {canManage&&<section><h2 className="text-xl font-semibold">{ui("Invoices")}</h2><table className="w-full"><thead><tr><th>{ui("Date")}</th><th>{ui("Amount")}</th><th>{ui("Status")}</th><th>{ui("Invoice")}</th></tr></thead><tbody>{invoices.data?.map(invoice=><tr key={invoice.id}><td>{new Date(invoice.updatedAt).toLocaleDateString()}</td><td>{new Intl.NumberFormat('en',{style:'currency',currency:invoice.currency.toUpperCase()}).format(invoice.amountCents/100)}</td><td>{invoice.status}</td><td>{invoice.hostedUrl&&<a href={invoice.hostedUrl} target="_blank" rel="noopener noreferrer">{ui("View invoice")}</a>}</td></tr>)}</tbody></table></section>}
  </section>;
}
