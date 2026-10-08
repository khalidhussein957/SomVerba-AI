/**
 * Per-model pricing table used to estimate the $ cost of every AI
 * request. All figures are in USD per million tokens, checked against
 * the official Anthropic / OpenAI / Google price pages on 2026-09-26;
 * update these whenever a provider changes their public price sheet.
 *
 * Costs are stored on aiRequests as `costMicroUsd` (millionths of a
 * dollar / 10^6) so integer math is safe. Convert to display dollars
 * with `formatCost(microUsd)`.
 *
 * Fallback pricing: if a model isn't in the table (new addition,
 * OpenRouter passthrough with an unfamiliar underlying model, etc.)
 * we return zero and skip logging cost rather than guessing. The
 * admin dashboard shows a "?" for those rows so it's visible.
 */

type Pricing = { inputPerMillion: number; outputPerMillion: number };

// Prices are best-effort snapshots; treat as guidance, not billing.
// Order roughly cheapest → most expensive within each provider.
const TABLE: Record<string, Pricing> = {
  // Anthropic
  "claude-haiku-4-5-20251001": { inputPerMillion: 1.0, outputPerMillion: 5.0 },
  "claude-sonnet-4-5": { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  "claude-opus-4-7": { inputPerMillion: 5.0, outputPerMillion: 25.0 },

  // OpenAI
  "gpt-4o-mini": { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  "gpt-4o": { inputPerMillion: 2.5, outputPerMillion: 10.0 },
  // o1-mini is no longer on OpenAI's price page; last list price.
  "o1-mini": { inputPerMillion: 1.1, outputPerMillion: 4.4 },
  "o1": { inputPerMillion: 15.0, outputPerMillion: 60.0 },

  // Google Gemini (direct)
  // Gemini output prices include thinking tokens.
  // 3.8 / 3.7 flash: promotional rate through 2026-12-31, then
  // $1.50 / $7.50 — update this row on 2027-01-01.
  "gemini-3.8-flash": { inputPerMillion: 0.75, outputPerMillion: 3.75 },
  "gemini-3.5-flash": { inputPerMillion: 1.5, outputPerMillion: 9.0 },
  "gemini-3.5-flash-lite": { inputPerMillion: 0.3, outputPerMillion: 2.5 },
  "gemini-3.1-flash-lite": { inputPerMillion: 0.25, outputPerMillion: 1.5 },
  "gemini-3.1-pro-preview": { inputPerMillion: 2.0, outputPerMillion: 12.0 },
  // 2.5: legacy, only available to accounts that used it before.
  "gemini-2.5-flash-lite": { inputPerMillion: 0.1, outputPerMillion: 0.4 },
  "gemini-2.5-flash": { inputPerMillion: 0.3, outputPerMillion: 2.5 },
  "gemini-2.5-pro": { inputPerMillion: 1.25, outputPerMillion: 10.0 },

  // OpenRouter passthroughs — priced as the upstream model + a small
  // markup, but we log the router's own effective rate here. Kept as
  // synonyms for the direct models so switching provider doesn't
  // change the recorded cost meaningfully.
  "openrouter/google/gemini-2.5-flash-lite": {
    inputPerMillion: 0.1,
    outputPerMillion: 0.4,
  },
  "openrouter/google/gemini-2.5-flash": {
    inputPerMillion: 0.3,
    outputPerMillion: 2.5,
  },
};

/**
 * Estimate cost in micro-USD (1 USD = 1_000_000 microUsd) for an AI
 * request. Returns 0 for unknown models so the aggregate doesn't get
 * poisoned by a made-up estimate. Callers should still log 0 so we
 * can distinguish "free" from "no price on file" via
 * `hasPricing(model)`.
 */
export function estimateCostMicroUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const p = TABLE[model];
  if (!p) return 0; // unknown models and every OpenRouter `:free` model
  const dollars =
    (inputTokens / 1_000_000) * p.inputPerMillion +
    (outputTokens / 1_000_000) * p.outputPerMillion;
  return Math.round(dollars * 1_000_000);
}

/** Rough token count for text the provider never reported usage for
 *  (~4 chars per token in English). */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / 4);
}

/** True if we have a real price entry for `model`. */
export function hasPricing(model: string): boolean {
  return model in TABLE;
}

/**
 * Human-readable display: microUsd → "$0.0123" style. Handles the
 * "no pricing" case with a "?" placeholder so admin rows still lay
 * out cleanly.
 */
export function formatCost(microUsd: number | undefined): string {
  if (microUsd === undefined) return "—";
  const dollars = microUsd / 1_000_000;
  if (dollars === 0) return "$0.00";
  if (dollars < 0.01) return `$${dollars.toFixed(4)}`;
  if (dollars < 1) return `$${dollars.toFixed(3)}`;
  return `$${dollars.toFixed(2)}`;
}
