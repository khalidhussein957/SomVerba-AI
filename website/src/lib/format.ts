/**
 * Formatting helpers shared across the dashboard + admin billing
 * surfaces. Keeping them centralised so a currency-symbol or
 * locale change lands in one file.
 */

export function formatUsdCents(
  cents: number,
  opts: { maximumFractionDigits?: number } = {},
): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: opts.maximumFractionDigits ?? 0,
  }).format(cents / 100);
}

export function formatDate(unixMs: number | undefined | null): string {
  if (!unixMs) return "—";
  return new Date(unixMs).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
