import {getUiText} from "@/i18n/server";
import { BillingPanel } from "@/components/dashboard/postgres-billing";
import {BillingNavigation} from '@/components/dashboard/billing-navigation';
import { readPendingPlanFromQuery } from "@/lib/pending-plan";
import {Link as Link} from "@/i18n/navigation";
export default async function SubscriptionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ui = await getUiText();

  const values = await searchParams;
  const params = new URLSearchParams();
  for (const key of ["checkout", "interval"])
    if (typeof values[key] === "string") params.set(key, values[key]);
  const selected = readPendingPlanFromQuery(params);
  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl space-y-6">
      <BillingNavigation view="plans"/>
      <Link
        href="/dashboard/ai-assistant?from=landing"
        className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4"
      >
        {ui("Return to the AI assistant")}</Link>
      <BillingPanel
        key={selected ? `${selected.planKey}:${selected.interval}` : "personal"}
        initialPlan={selected}
      />
    </div>
  );
}
