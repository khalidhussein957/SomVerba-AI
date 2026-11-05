'use client';

import {useLocale} from "next-intl";
import {useUiText} from "@/i18n/use-ui-text";
import {useEffect,useRef,useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {request} from '@/lib/postgres/client';
import {usePostgresSession} from '@/lib/postgres/session';
import type {Plan} from '@/server/postgres/entitlements';
type Order={id:string;status:'pending'|'unknown'|'paid'|'declined';provider:string;amountCents:number;transactionId:string|null};
type PlanSelection={seatCount?:number;planKey:string;interval:'month'|'year'};
export function WalletBilling({workspaceId,selectedPlan,renewalPlan,purpose="plan"}:{workspaceId?:string;purpose?:"plan"|"credits";selectedPlan?:PlanSelection;renewalPlan?:PlanSelection}){
  const ui = useUiText();
  const locale=useLocale();
  const money=(cents:number)=>new Intl.NumberFormat(locale,{style:"currency",currency:"USD"}).format(cents/100);
  const statusLabel=(status:string)=>ui(({pending:"Payment pending",unknown:"Payment unconfirmed",paid:"Paid",declined:"Payment declined"} as Record<string,string>)[status]??status);

 const user=usePostgresSession().data?.user.id,cache=useQueryClient(),scope=workspaceId?{workspaceId}:{},suffix=workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:'';
 const wallets=useQuery({queryKey:['postgres',user,'wallets',workspaceId],queryFn:()=>request<{providers:string[];orders:Order[]}>(`billing/wallets${suffix}`),enabled:!!user,refetchInterval:5000});
 const plans=useQuery({queryKey:['public-plans'],queryFn:()=>request<Plan[]>('billing/plans')});
 const packs=useQuery({queryKey:['postgres',user,'wallet-packs',workspaceId],queryFn:()=>request<{packs:{key:string;credits:number;priceCents:number}[]}>(`billing/credits${suffix}`),enabled:!!user&&purpose==='credits'});
 const [providerChoice,setProvider]=useState<string|null>(null),[phone,setPhone]=useState(''),[kind,setKind]=useState<'plan'|'credits'|'seats'>(purpose),[planChoice,setPlanKey]=useState<string|null>(selectedPlan?.planKey??null),[intervalChoice,setIntervalChoice]=useState<'month'|'year'|null>(selectedPlan?.interval??null),[seatChoice,setSeatCount]=useState<number|null>(selectedPlan?.seatCount??null),[packChoice,setPackKey]=useState<string|null>(null),[requestId,setRequestId]=useState(()=>crypto.randomUUID());
 const planKey=planChoice??renewalPlan?.planKey??(workspaceId?'team':'pro');
 const interval=intervalChoice??renewalPlan?.interval??'month';
 const seatCount=seatChoice??renewalPlan?.seatCount??3;
 const packKey=packChoice??packs.data?.packs[0]?.key??'';
 const provider=providerChoice??wallets.data?.providers[0]??'waafipay';
 const [previousPlan,setPreviousPlan]=useState(selectedPlan);
 if(selectedPlan!==previousPlan){setPreviousPlan(selectedPlan);if(selectedPlan){setPlanKey(selectedPlan.planKey);setIntervalChoice(selectedPlan.interval);if(selectedPlan.seatCount!==undefined)setSeatCount(selectedPlan.seatCount);setKind('plan');setRequestId(crypto.randomUUID());}}
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{if(selectedPlan){heading.current?.focus();heading.current?.scrollIntoView?.({block:"nearest"});}},[selectedPlan]);
 const refresh=()=>{void cache.invalidateQueries({queryKey:['postgres',user]});};
 const buy=useMutation({mutationFn:()=>request<Order>('billing/wallet-purchase',{...scope,requestId,provider,phone,kind,...(kind==='credits'?{packKey}:{planKey,interval,...(workspaceId?{seatCount}:{})})}),onSuccess:()=>setRequestId(crypto.randomUUID()),onSettled:refresh});
 const {mutate:check,isPending:checking,error:checkError}=useMutation({mutationFn:(id:string)=>request<Order>('billing/wallet-check',{...scope,requestId:id}),onSettled:refresh});
 const pending=wallets.data?.orders.find(order=>order.status==='pending'||order.status==='unknown');
 useEffect(()=>{if(checking||!pending?.transactionId||pending.provider!=='premier')return;const timer=setInterval(()=>check(pending.id),5000);return()=>clearInterval(timer);},[pending?.id,pending?.transactionId,pending?.provider,check,checking]);
 const configured=wallets.data?.providers??[];
 const loading=wallets.isPending||(purpose==='plan'?plans.isPending:packs.isPending);
 const selected=plans.data?.find(plan=>plan.key===planKey);
 const base=interval==='month'?selected?.priceMonthlyCents:selected?.priceYearlyCents;
 const seatPrice=interval==='month'?selected?.perSeatMonthlyCents:selected?.perSeatYearlyCents;
 const extra=workspaceId?Math.max(0,seatCount-(selected?.includedSeats??3)):0;
 const amount=kind==='credits'?packs.data?.packs.find(pack=>pack.key===packKey)?.priceCents:kind==='plan'&&base!==undefined&&(!extra||seatPrice!==undefined)?base+extra*(seatPrice??0):undefined;
 const productReady=kind==='credits'?packs.data?.packs.some(pack=>pack.key===packKey):!!selected&&(kind==='seats'||amount!==undefined);
 return <section id="wallet-payments" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6 [&_button]:min-h-11 [&_button]:rounded-md [&_button]:border [&_button]:px-3 [&_button]:py-2 [&_button:disabled]:opacity-50 [&_label]:grid [&_label]:gap-2 [&_label]:text-sm [&_input]:min-h-11 [&_input]:min-w-0 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:bg-background [&_input]:px-3 [&_select]:min-h-11 [&_select]:min-w-0 [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:bg-background [&_select]:px-3"><h2 ref={heading} tabIndex={-1} className="text-xl font-semibold focus-visible:outline-2 focus-visible:outline-primary">{ui("Mobile wallet payments")}</h2><p className="max-w-prose text-sm text-muted-foreground">{ui(purpose==='credits'?"Buy prepaid AI credits with WaafiPay or Premier Wallet.":"Pay with WaafiPay or Premier Wallet. Plans are prepaid for one month or year and expire unless you renew manually. No automatic charges.")}</p>
 {[wallets.error,plans.error,packs.error,buy.error,checkError].filter(Boolean).map((error,index)=><p className="break-words text-sm" role="alert" key={index}>{error!.message}</p>)}
 {selectedPlan&&<p role="status" className="text-sm">{ui("Selected plan ready for wallet payment.")}</p>}
 {loading?<p role="status">{ui("Loading payment options...")}</p>:wallets.error?<button onClick={()=>void wallets.refetch()}>{ui("Retry")}</button>:!configured.length?<p>{ui("Wallet payments are not configured yet.")}</p>:<form className="grid max-w-xl gap-4" onSubmit={event=>{event.preventDefault();if(productReady&&!buy.isPending&&!pending&&configured.includes(provider)){setPlanKey(planKey);setIntervalChoice(interval);setSeatCount(seatCount);setProvider(provider);setPackKey(packKey);buy.mutate();}}}><fieldset className="grid min-w-0 gap-4" disabled={buy.isPending||!!pending}>
 <label>{ui("Wallet provider ")}<select value={provider} onChange={event=>{setProvider(event.target.value);setRequestId(crypto.randomUUID());}}><option value="waafipay" disabled={!configured.includes('waafipay')}>{ui("WaafiPay")}</option><option value="premier" disabled={!configured.includes('premier')}>{ui("Premier Wallet")}</option></select></label>
 <label>{ui("Wallet phone number ")}<input required type="tel" pattern="\+?[1-9][0-9]{6,14}" value={phone} onChange={event=>{setPhone(event.target.value);setRequestId(crypto.randomUUID());}} placeholder="252..."/></label>
 {purpose==='plan'&&workspaceId&&<label>{ui("Purchase ")}<select value={kind} onChange={event=>{setKind(event.target.value as 'plan'|'credits'|'seats');setRequestId(crypto.randomUUID());}}><option value="plan">{ui("Prepaid plan or renewal")}</option>{workspaceId&&<option value="seats">{ui("Additional seats for current prepaid term")}</option>}</select></label>}
 {kind==='credits'?<label>{ui("Credit pack ")}<select value={packKey} onChange={event=>{setPackKey(event.target.value);setRequestId(crypto.randomUUID());}}>{packs.data?.packs.map(pack=><option key={pack.key} value={pack.key}>{pack.credits}{ui(" credits")}{' - '}{money(pack.priceCents)}</option>)}</select></label>:<><label>{ui("Prepaid plan ")}<select value={planKey} onChange={event=>{setPlanKey(event.target.value);setRequestId(crypto.randomUUID());}}>{plans.data?.filter(plan=>workspaceId?plan.key==='team':!['free','team'].includes(plan.key)).map(plan=><option key={plan.key} value={plan.key}>{plan.displayName}{' - '}{money((interval==='month'?plan.priceMonthlyCents:plan.priceYearlyCents)??0)} / {ui(interval==='month'?'month':'year')}</option>)}</select></label><label>{ui("Prepaid term ")}<select value={interval} onChange={event=>{setIntervalChoice(event.target.value as 'month'|'year');setRequestId(crypto.randomUUID());}}><option value="month">{ui("One month")}</option><option value="year">{ui("One year")}</option></select></label>{workspaceId&&<label>{ui("Total prepaid seats ")}<input type="number" min={3} max={10000} value={seatCount} onChange={event=>{setSeatCount(Number(event.target.value));setRequestId(crypto.randomUUID());}}/></label>}</>}
 <p className="text-sm" role="status">{amount!==undefined?<>{ui("Payment total")}: <strong>{money(amount)}</strong></>:ui(kind==='seats'?"The prorated seat amount will be shown on your phone before approval.":"Payment pricing is unavailable. Please try again later.")}</p>
 <p className="text-sm text-muted-foreground">{ui(purpose==='credits'?"Approve the payment amount shown on your phone.":"Approve the amount shown on your phone. Extra Team seats add the configured seat price. Seat increases during a term are prorated; decreases and plan changes are available after expiry.")}</p>
 <button disabled={!productReady||buy.isPending||!!pending||!configured.includes(provider)} type="submit">{buy.isPending?ui("Waiting for wallet response..."):ui("Request wallet payment")}</button></fieldset></form>}
 {pending&&<div role="status" className="break-words text-sm"><p>{pending.status==='unknown'?ui("Payment outcome is unconfirmed. Contact support with the order ID; do not pay again."):ui("Awaiting wallet approval. Do not pay again.")}{ui(" Order: ")}{pending.id}</p>{pending.transactionId&&pending.provider==='premier'&&<button disabled={checking} onClick={()=>check(pending.id)}>{ui("Check payment status")}</button>}</div>}
 {(plans.error||packs.error)&&<button onClick={()=>{void plans.refetch();void packs.refetch();}}>{ui("Retry")}</button>}
 {wallets.data?.orders.length===0&&<p className="text-sm text-muted-foreground">{ui("No wallet payments yet.")}</p>}
 <ul className="divide-y text-sm">{wallets.data?.orders.map(order=><li className="break-all py-3" key={order.id}>{order.provider}{' - '}{money(order.amountCents)}{' - '}{statusLabel(order.status)}{' - '}{order.id}</li>)}</ul>
 </section>;
}
