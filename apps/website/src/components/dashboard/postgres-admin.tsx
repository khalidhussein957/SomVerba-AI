'use client';
import {confirmAction} from "@/lib/app-dialogs";

import {useUiText} from "@/i18n/use-ui-text";
import {WalletReconciliation} from './wallet-reconciliation';
import {useState} from 'react';
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {request} from '@/lib/postgres/client';
import {usePostgresSession,useAdminAccess} from '@/lib/postgres/session';
import type {Plan} from '@/server/postgres/entitlements';
export function AdminPanel({section}:{section:'overview'|'users'|'billing'|'ai'}){
  const ui = useUiText();

 const session=usePostgresSession();const user=session.data?.user.id;const access=useAdminAccess();
 if(access.isPending)return <p role="status">{ui("Checking administrator access…")}</p>;
 if(access.error||!access.data?.isAdmin)return <p role="alert">{ui("Administrator access required.")}</p>;
 return <AdminContent section={section} user={user!}/>;
}
function AdminContent({section,user}:{section:'overview'|'users'|'billing'|'ai';user:string}){
  const ui = useUiText();

 const cache=useQueryClient();const key=['postgres',user,'admin'];
 const stats=useQuery({queryKey:[...key,'stats'],queryFn:()=>request<{users:number;documents:number;ai:{total:number;failed:number;input_tokens:number;output_tokens:number;cost_micro_usd:number};revenue:{cents:number;invoices:number};feedback:{rating:string;count:number}[]}>('admin/stats')});
 const plans=useQuery({queryKey:[...key,'plans'],queryFn:()=>request<{key:string;config:Plan}[]>('admin/plans')});
 const [cursor,setCursor]=useState<string|null>(null);
 const users=useQuery({queryKey:[...key,'users',cursor],enabled:section==='users',queryFn:()=>request<{items:{id:string;name:string;email:string;planKey:string|null;smallCount:number;largeCount:number;status:string|null}[];nextCursor:string|null}>(`admin/users${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`)});
 const activity=useQuery({queryKey:[...key,'activity',cursor],enabled:section==='ai',queryFn:()=>request<{items:{id:string;feature:string;model:string;status:string;error:string|null;email:string;input_tokens:number;output_tokens:number;cost_micro_usd:number;created_at:string}[];nextCursor:string|null}>(`admin/activity${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`)});
 const subscribers=useQuery({queryKey:[...key,'subscribers'],enabled:section==='billing',queryFn:()=>request<{id:string;email:string|null;workspace:string|null;plan_key:string;status:string|null;credits:number}[]>('admin/subscribers')});
 const events=useQuery({queryKey:[...key,'events'],enabled:section==='billing',queryFn:()=>request<{id:string;type:string;livemode:boolean;processed_at:string}[]>('admin/events')});
 const credits=useQuery({queryKey:[...key,'credits'],enabled:section==='billing',queryFn:()=>request<{packs:{key:string;credits:number;priceCents:number;active:boolean}[];costs:{feature:string;cost:number}[]}>('admin/credits')});
 const update=useMutation({mutationFn:({path,body}:{path:string;body:unknown})=>request(`admin/${path}`,body),onSuccess:()=>{void cache.invalidateQueries({queryKey:key});}});
 const workspaces=useQuery({queryKey:[...key,'workspaces'],enabled:section==='overview',queryFn:()=>request<{id:string;name:string;system_prompt:string;email:string|null}[]>('admin/workspaces')});
 const [feature,setFeature]=useState('improve');const [cost,setCost]=useState(1);
 return <main className="space-y-6 [&_button]:rounded [&_button]:border [&_button]:p-2 [&_input]:rounded [&_input]:border [&_input]:p-2 [&_select]:border [&_select]:p-2">
 <h1 className="text-3xl font-semibold">{section==='overview'?ui("Administration"):section==='users'?ui("Manage users"):section==='billing'?ui("Subscriptions and credits"):ui("AI usage and feedback")}</h1>
 {[stats.error,plans.error,users.error,activity.error,subscribers.error,events.error,credits.error,update.error].filter(Boolean).map((error,i)=><p role="alert" key={i}>{error!.message}</p>)}
 {update.isSuccess&&<p role="status">{ui("Changes saved.")}</p>}
 {stats.data&&<div className="grid gap-3 sm:grid-cols-3">{Object.entries({Users:stats.data.users,Documents:stats.data.documents,'AI requests (30 days)':stats.data.ai.total,'Failed requests':stats.data.ai.failed,'Input tokens':stats.data.ai.input_tokens,'Output tokens':stats.data.ai.output_tokens,'Estimated AI cost (USD)':(stats.data.ai.cost_micro_usd/1000000).toFixed(4),'Paid invoices (30 days)':stats.data.revenue.invoices,'Revenue (USD)':(stats.data.revenue.cents/100).toFixed(2)}).map(([label,value])=><div className="rounded border p-4" key={label}><p>{label}</p><strong>{value}</strong></div>)}</div>}
 {section==='users'&&<><table className="w-full"><thead><tr><th>{ui("Name")}</th><th>{ui("Email")}</th><th>{ui("Plan")}</th><th>{ui("Usage")}</th><th>{ui("Actions")}</th></tr></thead><tbody>{users.data?.items.map(row=><tr key={row.id}><td>{row.name}</td><td>{row.email}</td><td><select aria-label={`Plan for ${row.email}`} value={row.planKey??'free'} disabled={update.isPending} onChange={e=>update.mutate({path:'user-plan',body:{userId:row.id,planKey:e.target.value}})}>{plans.data?.map(plan=><option key={plan.key} value={plan.key}>{plan.config.displayName}</option>)}</select></td><td>{row.smallCount}{ui(" standard / ")}{row.largeCount}{ui(" premium")}</td><td><button disabled={update.isPending} onClick={async ()=>{if((await confirmAction(`Reset monthly usage for ${row.email}?`)))update.mutate({path:'reset-usage',body:{userId:row.id}});}}>{ui("Reset usage")}</button></td></tr>)}</tbody></table>{users.data?.nextCursor&&<button onClick={()=>setCursor(users.data!.nextCursor)}>{ui("Next users")}</button>}</>}
 {(section==='overview'||section==='billing')&&<section><h2 className="text-xl">{ui("Plans and limits")}</h2>{plans.data?.map(plan=><PlanEditor key={JSON.stringify(plan)} plan={plan.config} save={config=>update.mutate({path:'plans',body:config})} pending={update.isPending}/>)}</section>}
 {section==='billing'&&<><WalletReconciliation/><h2 className="text-xl">{ui("Credit packs")}</h2>{credits.data?.packs.map(pack=><PackEditor key={JSON.stringify(pack)} pack={pack} save={body=>update.mutate({path:'credit-pack',body})} pending={update.isPending}/>)}<form onSubmit={e=>{e.preventDefault();update.mutate({path:'credit-cost',body:{feature,cost}});}}><label>{ui("Feature ")}<input required value={feature} onChange={e=>setFeature(e.target.value)}/></label><label>{ui("Standard credit cost ")}<input type="number" min={1} max={100000} value={cost} onChange={e=>setCost(Number(e.target.value))}/></label><button disabled={update.isPending}>{ui("Save credit cost")}</button></form><ul>{credits.data?.costs.map(value=><li key={value.feature}>{value.feature}: {value.cost}{ui(" credits")}</li>)}</ul><h2 className="text-xl">{ui("Subscribers")}</h2><table className="w-full"><tbody>{subscribers.data?.map(value=><tr key={value.id}><td>{value.email??value.workspace}</td><td>{value.plan_key}</td><td>{value.status??'manual grant'}</td><td>{value.credits}{ui(" credits")}</td></tr>)}</tbody></table><h2 className="text-xl">{ui("Billing events")}</h2><ul>{events.data?.map(event=><li key={event.id}>{event.type} · {event.livemode?ui("Live"):ui("Test")} · {new Date(event.processed_at).toLocaleString()}</li>)}</ul></>}
 {section==='ai'&&<><h2>{ui("Feedback")}</h2><ul>{stats.data?.feedback.map(row=><li key={row.rating}>{row.rating}: {row.count}</li>)}</ul><table className="w-full"><thead><tr><th>{ui("User")}</th><th>{ui("Feature")}</th><th>{ui("Model")}</th><th>{ui("Result")}</th><th>{ui("Tokens")}</th><th>{ui("Error")}</th></tr></thead><tbody>{activity.data?.items.map(row=><tr key={row.id}><td>{row.email}</td><td>{row.feature}</td><td>{row.model}</td><td>{row.status}</td><td>{row.input_tokens} / {row.output_tokens}</td><td>{row.error}</td></tr>)}</tbody></table>{activity.data?.nextCursor&&<button onClick={()=>setCursor(activity.data!.nextCursor)}>{ui("Next requests")}</button>}</>}
 {section==='overview'&&<section><h2>{ui("Workspace instructions")}</h2>{workspaces.error&&<p role="alert">{workspaces.error.message}</p>}<ul>{workspaces.data?.map(workspace=><li className="my-2 rounded border p-3" key={workspace.id}><strong>{workspace.name}</strong><p>{workspace.email}</p><p className="whitespace-pre-wrap">{workspace.system_prompt||'No custom instructions'}</p></li>)}</ul></section>}
 </main>;
}
function PlanEditor({plan,save,pending}:{plan:Plan;save:(plan:Plan)=>void;pending:boolean}){
  const ui = useUiText();

 const [value,setValue]=useState(plan);const [modelJson,setModelJson]=useState(JSON.stringify(plan.featureModels??{},null,2));const [error,setError]=useState('');
 return <details className="my-3 rounded border p-4"><summary>{plan.displayName}</summary><form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();try{save({...value,featureModels:JSON.parse(modelJson)});setError('');}catch{setError('Feature models must be a JSON object mapping feature names to model names.');}}}>
 {(['displayName','smallModel','largeModel','snapPriceIdMonthly','snapPriceIdYearly','snapSeatPriceIdMonthly','snapSeatPriceIdYearly'] as const).map(field=><label key={field}>{field}<input className="block w-full" value={value[field]??''} onChange={e=>setValue({...value,[field]:e.target.value||undefined})}/></label>)}
 {(['monthlyQuotaSmall','monthlyQuotaLarge','maxInputChars','smallThresholdChars','maxDocuments','maxFileStorageMb','monthlyResearchQueries','priceMonthlyCents','priceYearlyCents','includedSeats','perSeatMonthlyCents','perSeatYearlyCents'] as const).map(field=><label key={field}>{field}<input type="number" min={0} className="block w-full" value={value[field]??''} onChange={e=>setValue({...value,[field]:e.target.value===''?undefined:Number(e.target.value)})}/></label>)}
 <label>{ui("Allowed actions (comma separated)")}<input className="block w-full" value={value.allowedIntents.join(',')} onChange={e=>setValue({...value,allowedIntents:e.target.value.split(',').map(value=>value.trim()).filter(Boolean)})}/></label><label>{ui("Models by feature")}<textarea className="block w-full border" rows={5} value={modelJson} onChange={e=>setModelJson(e.target.value)}/></label>{error&&<p role="alert">{error}</p>}<button disabled={pending}>{ui("Save plan")}</button></form></details>;
}
function PackEditor({pack,save,pending}:{pack:{key:string;credits:number;priceCents:number;active:boolean};save:(body:unknown)=>void;pending:boolean}){
  const ui = useUiText();
const [price,setPrice]=useState(pack.priceCents);const [active,setActive]=useState(pack.active);return <form className="flex gap-3" onSubmit={e=>{e.preventDefault();save({key:pack.key,priceCents:price,active});}}><span>{pack.credits}{ui(" credits")}</span><label>{ui("Price (cents)")}<input type="number" min={1} value={price} onChange={e=>setPrice(Number(e.target.value))}/></label><label>{ui("Active")}<input type="checkbox" checked={active} onChange={e=>setActive(e.target.checked)}/></label><button disabled={pending}>{ui("Save pack")}</button></form>;}
