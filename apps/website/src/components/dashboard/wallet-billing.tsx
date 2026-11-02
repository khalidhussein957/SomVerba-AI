'use client';

import {useUiText} from "@/i18n/use-ui-text";
import {useEffect,useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {request} from '@/lib/postgres/client';
import {usePostgresSession} from '@/lib/postgres/session';
import type {Plan} from '@/server/postgres/entitlements';
type Order={id:string;status:'pending'|'unknown'|'paid'|'declined';provider:string;amountCents:number;transactionId:string|null};
export function WalletBilling({workspaceId,selectedPlan}:{workspaceId?:string;selectedPlan?:{planKey:string;interval:'month'|'year'}}){
  const ui = useUiText();

 const user=usePostgresSession().data?.user.id,cache=useQueryClient(),scope=workspaceId?{workspaceId}:{},suffix=workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:'';
 const wallets=useQuery({queryKey:['postgres',user,'wallets',workspaceId],queryFn:()=>request<{providers:string[];orders:Order[]}>(`billing/wallets${suffix}`),enabled:!!user,refetchInterval:5000});
 const plans=useQuery({queryKey:['public-plans'],queryFn:()=>request<Plan[]>('billing/plans')});
 const packs=useQuery({queryKey:['postgres',user,'wallet-packs',workspaceId],queryFn:()=>request<{packs:{key:string;credits:number;priceCents:number}[]}>(`billing/credits${suffix}`),enabled:!!user});
 const [provider,setProvider]=useState('waafipay'),[phone,setPhone]=useState(''),[kind,setKind]=useState('plan'),[planKey,setPlanKey]=useState(selectedPlan?.planKey??(workspaceId?'team':'pro')),[interval,setIntervalChoice]=useState(selectedPlan?.interval??'month'),[seatCount,setSeatCount]=useState(3),[packKey,setPackKey]=useState('credits_100'),[requestId,setRequestId]=useState(()=>crypto.randomUUID());
 const [previousPlan,setPreviousPlan]=useState(selectedPlan);
 if(selectedPlan!==previousPlan){setPreviousPlan(selectedPlan);if(selectedPlan){setPlanKey(selectedPlan.planKey);setIntervalChoice(selectedPlan.interval);setKind('plan');}}
 const refresh=()=>{void cache.invalidateQueries({queryKey:['postgres',user]});};
 const buy=useMutation({mutationFn:()=>request<Order>('billing/wallet-purchase',{...scope,requestId,provider,phone,kind,...(kind==='credits'?{packKey}:{planKey,interval,...(workspaceId?{seatCount}:{})})}),onSuccess:()=>setRequestId(crypto.randomUUID()),onSettled:refresh});
 const {mutate:check,isPending:checking,error:checkError}=useMutation({mutationFn:(id:string)=>request<Order>('billing/wallet-check',{...scope,requestId:id}),onSettled:refresh});
 const pending=wallets.data?.orders.find(order=>order.status==='pending'||order.status==='unknown');
 useEffect(()=>{if(checking||!pending?.transactionId||pending.provider!=='premier')return;const timer=setInterval(()=>check(pending.id),5000);return()=>clearInterval(timer);},[pending?.id,pending?.transactionId,pending?.provider,check,checking]);
 const configured=wallets.data?.providers??[];
 const productReady=kind==='credits'?packs.data?.packs.some(pack=>pack.key===packKey):plans.data?.some(plan=>plan.key===planKey);
 return <section id="wallet-payments" className="space-y-3 rounded-xl border p-5"><h2 className="text-xl font-semibold">{ui("Mobile wallet payments")}</h2><p>{ui("Pay with WaafiPay or Premier Wallet. Plans are prepaid for one month or year and expire unless you renew manually. No automatic charges.")}</p>
 {[wallets.error,plans.error,packs.error,buy.error,checkError].filter(Boolean).map((error,index)=><p role="alert" key={index}>{error!.message}</p>)}
 {!configured.length?<p>{ui("Wallet payments are not configured yet.")}</p>:<form className="grid gap-3" onSubmit={event=>{event.preventDefault();if(productReady&&!buy.isPending&&!pending&&configured.includes(provider))buy.mutate();}}>
 <label>{ui("Wallet provider ")}<select value={provider} onChange={event=>setProvider(event.target.value)}><option value="waafipay" disabled={!configured.includes('waafipay')}>{ui("WaafiPay")}</option><option value="premier" disabled={!configured.includes('premier')}>{ui("Premier Wallet")}</option></select></label>
 <label>{ui("Wallet phone number ")}<input required type="tel" pattern="\+?[1-9][0-9]{6,14}" value={phone} onChange={event=>setPhone(event.target.value)} placeholder="252…"/></label>
 <label>{ui("Purchase ")}<select value={kind} onChange={event=>setKind(event.target.value)}><option value="plan">{ui("Prepaid plan or renewal")}</option><option value="credits">{ui("AI credits")}</option>{workspaceId&&<option value="seats">{ui("Additional seats for current prepaid term")}</option>}</select></label>
 {kind==='credits'?<label>{ui("Credit pack ")}<select value={packKey} onChange={event=>setPackKey(event.target.value)}>{packs.data?.packs.map(pack=><option key={pack.key} value={pack.key}>{pack.credits}{ui(" credits · $")}{(pack.priceCents/100).toFixed(2)}</option>)}</select></label>:<><label>{ui("Prepaid plan ")}<select value={planKey} onChange={event=>setPlanKey(event.target.value)}>{plans.data?.filter(plan=>workspaceId?plan.key==='team':!['free','team'].includes(plan.key)).map(plan=><option key={plan.key} value={plan.key}>{plan.displayName} · ${((interval==='month'?plan.priceMonthlyCents:plan.priceYearlyCents)??0)/100} / {interval}</option>)}</select></label><label>{ui("Prepaid term ")}<select value={interval} onChange={event=>setIntervalChoice(event.target.value as 'month'|'year')}><option value="month">{ui("One month")}</option><option value="year">{ui("One year")}</option></select></label>{workspaceId&&<label>{ui("Total prepaid seats ")}<input type="number" min={3} max={10000} value={seatCount} onChange={event=>setSeatCount(Number(event.target.value))}/></label>}</>}
 <p>{ui("Approve the amount shown on your phone. Extra Team seats add the configured seat price. Seat increases during a term are prorated; decreases and plan changes are available after expiry.")}</p>
 <button disabled={!productReady||buy.isPending||!!pending||!configured.includes(provider)} type="submit">{buy.isPending?ui("Waiting for wallet response…"):ui("Request wallet payment")}</button></form>}
 {pending&&<div role="status"><p>{pending.status==='unknown'?ui("Payment outcome is unconfirmed. Contact support with the order ID; do not pay again."):ui("Awaiting wallet approval. Do not pay again.")}{ui(" Order: ")}{pending.id}</p>{pending.transactionId&&pending.provider==='premier'&&<button disabled={checking} onClick={()=>check(pending.id)}>{ui("Check payment status")}</button>}</div>}
 <ul>{wallets.data?.orders.map(order=><li key={order.id}>{order.provider} · ${(order.amountCents/100).toFixed(2)} · {order.status} · {order.id}</li>)}</ul>
 </section>;
}
