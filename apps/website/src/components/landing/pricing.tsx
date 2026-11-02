"use client";
import { useLocale } from "next-intl";

import { useUiText } from "@/i18n/use-ui-text";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check } from "lucide-react";
import { Link as Link } from "@/i18n/navigation";
import { request } from "@/lib/postgres/client";
import { SEED_PLANS } from "../../../../../shared/plans";
type Plan = {
  key: string;
  displayName: string;
  priceMonthlyCents?: number;
  priceYearlyCents?: number;
  monthlyQuotaSmall: number;
  monthlyQuotaLarge: number;
  maxDocuments?: number;
  hasMonthlyCheckout?: boolean;
  hasYearlyCheckout?: boolean;
};
const descriptions: Record<string, string> = {
  pro: "For everyday writing.",
  academic: "For proposals, papers, and theses.",
  team: "For working together.",
};
const money = (cents: number, locale: string) =>
  new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
export function LandingPricing() {
  const ui = useUiText();
  const locale = useLocale();

  const [annual, setAnnual] = useState(false);
  const { data, error } = useQuery({
    queryKey: ["public-plans"],
    queryFn: () => request<Plan[]>("billing/plans"),
    retry: false,
  });
  const plans: readonly Plan[] = data ?? SEED_PLANS;
  const paid = plans
    .filter((plan) => plan.key !== "free")
    .sort(
      (a, b) =>
        (a.priceMonthlyCents ?? Infinity) - (b.priceMonthlyCents ?? Infinity),
    );
  return (
    <section
      id="pricing"
      className="sv-pricing"
      aria-labelledby="pricing-title"
    >
      <div className="sv-pricing-inner">
        <div className="sv-price-header">
          <h2 id="pricing-title">{ui("A plan for the way you work.")}</h2>
          <p>
            {ui(
              "Paid plans with a monthly AI allowance. Add credits when you need more.",
            )}
          </p>
        </div>
        <div
          className="sv-billing-toggle"
          role="group"
          aria-label={ui("Billing interval")}
        >
          {[false, true].map((year) => (
            <button
              key={String(year)}
              type="button"
              aria-pressed={annual === year}
              onClick={() => setAnnual(year)}
            >
              {year ? ui("Yearly") : ui("Monthly")}
            </button>
          ))}
        </div>
        <div className="sv-plan-grid">
          {paid.map((plan) => {
            const cents = annual
              ? plan.priceYearlyCents
              : plan.priceMonthlyCents;
            const priced = typeof cents === "number" && cents > 0;
            const ready =
              !!data &&
              priced &&
              (annual ? plan.hasYearlyCheckout : plan.hasMonthlyCheckout);
            const href = ready
              ? plan.key === "team"
                ? "/auth/sign-up?redirect=%2Fdashboard%2Fworkspace"
                : `/auth/sign-up?plan=${encodeURIComponent(plan.key)}&interval=${annual ? "year" : "month"}`
              : "/contact";
            const features =
              plan.key === "academic"
                ? [
                    "Proposals and guided chapters",
                    "Research sources and citations",
                    `${plan.maxDocuments ?? "Unlimited"} documents`,
                  ]
                : plan.key === "team"
                  ? [
                      "Shared team workspace",
                      "Comments and collaboration",
                      "Workspace billing",
                    ]
                  : [
                      "AI writing and editing",
                      "Research and citation tools",
                      `${plan.maxDocuments ?? "Unlimited"} documents`,
                    ];
            return (
              <article
                key={plan.key}
                className={`sv-plan ${plan.key === "academic" ? "sv-plan-featured" : ""}`}
              >
                <div className="sv-plan-name">
                  <h3>{plan.displayName}</h3>
                  {plan.key === "academic" && (
                    <span className="sv-plan-badge">
                      {ui("For researchers")}
                    </span>
                  )}
                </div>
                <p className="sv-plan-description">
                  {ui(descriptions[plan.key] ?? "For your writing workflow.")}
                </p>
                <p className="sv-plan-price">
                  {priced ? money(cents, locale) : ui("Let’s talk")}
                  {priced && (
                    <span> / {annual ? ui("year") : ui("month")}</span>
                  )}
                </p>
                <p className="sv-plan-billing">
                  {plan.key === "team"
                    ? ui("Base price. Extra seats may cost more.")
                    : annual
                      ? ui("Billed once a year.")
                      : ui("Billed monthly.")}
                </p>
                <ul>
                  {features.map((feature) => (
                    <li key={feature}>
                      <Check size={14} aria-hidden />
                      {/^\d+ documents$/.test(feature)
                        ? feature.replace("documents", ui("documents"))
                        : ui(feature)}
                    </li>
                  ))}
                </ul>
                <details>
                  <summary>{ui("See monthly AI allowance")}</summary>
                  <p>
                    {plan.monthlyQuotaSmall.toLocaleString(locale)}
                    {ui(" standard actions")}
                    <br />
                    {plan.monthlyQuotaLarge.toLocaleString(locale)}
                    {ui(" premium actions")}
                    <br />
                    {ui("Allowances renew each month.")}
                  </p>
                </details>
                <Link className="sv-plan-link" href={href}>
                  {ready
                    ? plan.key === "team"
                      ? ui("Set up your team")
                      : `${ui("Choose")} ${plan.displayName}`
                    : ui("Ask about this plan")}
                  <ArrowRight size={14} aria-hidden />
                </Link>
              </article>
            );
          })}
        </div>
        {(!data || paid.length === 0) && (
          <p className="sv-pricing-status" role="status">
            {error
              ? ui(
                  "Live pricing is unavailable. Shown prices are defaults; contact us to confirm.",
                )
              : paid.length === 0
                ? ui("Plans are being updated. Contact us for current pricing.")
                : ui("Showing default prices while we check availability.")}
          </p>
        )}
      </div>
    </section>
  );
}
