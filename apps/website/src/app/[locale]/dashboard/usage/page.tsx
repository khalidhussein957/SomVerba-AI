import {BillingNavigation} from '@/components/dashboard/billing-navigation';
import {UsagePanel} from '@/components/dashboard/usage-panel';
export default async function UsagePage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const creditCheckout=params.credits==='success'||params.credits==='cancel'?params.credits:undefined;
  return <div className="mx-auto w-full min-w-0 max-w-5xl space-y-6"><BillingNavigation view="usage"/><UsagePanel creditCheckout={creditCheckout}/></div>;
}
