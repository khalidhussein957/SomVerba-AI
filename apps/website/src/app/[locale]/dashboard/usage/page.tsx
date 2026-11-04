import {BillingNavigation} from '@/components/dashboard/billing-navigation';
import {UsagePanel} from '@/components/dashboard/usage-panel';
export default function UsagePage() {
  return <div className="mx-auto w-full min-w-0 max-w-5xl space-y-6"><BillingNavigation view="usage"/><UsagePanel/></div>;
}
