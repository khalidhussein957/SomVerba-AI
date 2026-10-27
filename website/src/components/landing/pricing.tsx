"use client";

import {request} from "@/lib/postgres/client";
import { useQuery } from "@tanstack/react-query";
import { PricingSection, type PricingPlan } from "@/components/ui/pricing";

/**
 * Landing pricing section. Fetches plans from PostgreSQL so pricing +
 * quotas stay in sync with the `plans` table (single source of
 * truth); maps them into the shape the shared `PricingSection`
 * component expects.
 *
 * Rules:
 *   - Free is always shown.
 *   - Paid plans without a SNAP price id fall through to a
 *     "Contact sales" CTA so users can't hit a checkout that
 *     will just error server-side.
 *   - The `Team` plan is intentionally excluded from the marketing
 *     grid to keep the layout at three columns; visitors can find
 *     it inside the dashboard once they sign up.
 */

const DESCRIPTIONS: Record<string, string> = {
  free: "For everyday writing.",
  pro: "For advanced writing & tone control.",
  academic: "For research & academic study.",
  team: "For collaborating groups.",
};

function centsToDollars(cents: number | undefined): string {
  if (cents === undefined) return "0";
  return String(Math.round(cents / 100));
}

function yearlyPerMonth(yearlyCents: number | undefined): string {
  if (yearlyCents === undefined || yearlyCents === 0) return "0";
  return String(Math.round(yearlyCents / 12 / 100));
}

function buildFeatures(plan: PublicPlan): string[] {
  const bits: string[] = [];
  if (plan.monthlyQuotaSmall > 0) {
    bits.push(
      `${plan.monthlyQuotaSmall.toLocaleString()} standard AI actions / mo`,
    );
  }
  if (plan.monthlyQuotaLarge > 0) {
    bits.push(
      `${plan.monthlyQuotaLarge.toLocaleString()} premium AI actions / mo`,
    );
  }
  bits.push(
    plan.maxDocuments === undefined
      ? "Unlimited documents"
      : `${plan.maxDocuments.toLocaleString()} documents`,
  );
  bits.push(
    plan.maxFileStorageMb === undefined
      ? "Unlimited file storage"
      : plan.maxFileStorageMb >= 1000
        ? `${(plan.maxFileStorageMb / 1000).toFixed(0)} GB file storage`
        : `${plan.maxFileStorageMb} MB file storage`,
  );
  bits.push(
    plan.monthlyResearchQueries === undefined
      ? "Unlimited research searches"
      : `${plan.monthlyResearchQueries.toLocaleString()} research searches / mo`,
  );
  if (plan.key === "academic") bits.push("Academic project intelligence");
  return bits;
}

type PublicPlan = {
  _id: string;
  key: string;
  displayName: string;
  monthlyQuotaSmall: number;
  monthlyQuotaLarge: number;
  maxDocuments?: number;
  maxFileStorageMb?: number;
  monthlyResearchQueries?: number;
  priceMonthlyCents?: number;
  priceYearlyCents?: number;
  hasPaidCheckout: boolean;
  hasMonthlyCheckout?: boolean;
  hasYearlyCheckout?: boolean;
};

function toPricingPlan(plan: PublicPlan): PricingPlan {
  const isFree = plan.key === "free";
  const isPopular = plan.key === "pro";
  const monthlyAvailable=plan.hasMonthlyCheckout??plan.hasPaidCheckout;
  const yearlyAvailable=plan.hasYearlyCheckout??plan.hasPaidCheckout;
  const monthlyDollars = isFree ? "0" : centsToDollars(plan.priceMonthlyCents);
  const yearlyDollars = isFree ? "0" : yearlyPerMonth(plan.priceYearlyCents);
  const href = isFree
    ? "/auth/sign-up?plan=free"
    : monthlyAvailable
      ? `/auth/sign-up?plan=${plan.key}&interval=month`
      : "/contact";
  const buttonText = isFree
    ? "Start free"
    : monthlyAvailable
      ? `Start ${plan.displayName}`
      : "Contact sales";
  return {
    name: plan.displayName,
    price: monthlyDollars,
    yearlyPrice: yearlyDollars,
    period: "month",
    features: buildFeatures(plan),
    description: DESCRIPTIONS[plan.key] ?? "",
    buttonText,
    href,
    yearlyHref:isFree?href:yearlyAvailable?`/auth/sign-up?plan=${encodeURIComponent(plan.key)}&interval=year`:'/contact',
    yearlyButtonText:isFree?'Start free':yearlyAvailable?`Start ${plan.displayName}`:'Contact sales',
    isPopular,
  };
}

function fallbackPlans(): PricingPlan[] {
  // Used before the plans query resolves (or if the deployment isn't reachable).
  // Keeps the marketing page rendering something instead of a blank
  // slot; the visible amounts still come from the seed defaults so
  // the landing page never looks empty.
  const staticPlans: PricingPlan[] = [
    {
      name: "Free",
      price: "0",
      yearlyPrice: "0",
      period: "month",
      description: DESCRIPTIONS.free,
      buttonText: "Start free",
      href: "/auth/sign-up?plan=free",
      features: [
        "50 standard AI actions / mo",
        "5 documents",
        "25 MB file storage",
        "20 research searches / mo",
      ],
    },
    {
      name: "Pro",
      price: "12",
      yearlyPrice: "10",
      period: "month",
      description: DESCRIPTIONS.pro,
      buttonText: "Contact sales",
      href: "/contact",
      yearlyHref: "/contact",
      isPopular: true,
      features: [
        "500 standard AI actions / mo",
        "200 premium AI actions / mo",
        "100 documents",
        "500 MB file storage",
        "500 research searches / mo",
      ],
    },
    {
      name: "Academic",
      price: "25",
      yearlyPrice: "21",
      period: "month",
      description: DESCRIPTIONS.academic,
      buttonText: "Contact sales",
      href: "/contact",
      yearlyHref: "/contact",
      features: [
        "2,000 standard AI actions / mo",
        "800 premium AI actions / mo",
        "500 documents",
        "2 GB file storage",
        "Academic project intelligence",
      ],
    },
  ];
  return staticPlans;
}

export function LandingPricing() {
  const {data:plans} = useQuery({queryKey:["public-plans"],queryFn:()=>request<PublicPlan[]>("billing/plans"),retry:false});


  const marketingPlans = plans === undefined ? fallbackPlans() : plans
    .filter((p) => p.key !== "team") // 3-column marketing grid
    .sort((a, b) => {
      if (a.key === "free") return -1;
      if (b.key === "free") return 1;
      return (a.priceMonthlyCents ?? 0) - (b.priceMonthlyCents ?? 0);
    })
    .map(toPricingPlan);

  return (
    <PricingSection
      plans={marketingPlans}
      title="Start free. Grow when you need to."
      description="Every plan includes the writing editor, AI assistance, and research tools. Upgrade for higher limits and premium models."
    />
  );
}
