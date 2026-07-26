"use client";

import { UsageCard } from "@/components/dashboard/usage-card";
import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function SubscriptionPage() {
  return (
    <div className="space-y-8">
      <UsageCard />
      <PlaceholderPage
        eyebrow="Subscription"
        title="Plans & billing"
        description="Upgrade to Pro or Academic, manage payment methods, and view invoices. Billing goes live once we open self-service upgrades."
      />
    </div>
  );
}
