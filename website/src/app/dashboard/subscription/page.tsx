import {BillingPanel} from '@/components/dashboard/postgres-billing';
import {readPendingPlanFromQuery} from '@/lib/pending-plan';
export default async function SubscriptionPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const values=await searchParams;const params=new URLSearchParams();
  for(const key of ['checkout','interval'])if(typeof values[key]==='string')params.set(key,values[key]);
  const selected=readPendingPlanFromQuery(params);
  return <BillingPanel key={selected?`${selected.planKey}:${selected.interval}`:'personal'} initialPlan={selected}/>;
}
