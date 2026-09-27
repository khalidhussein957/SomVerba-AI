import { type Infer, v } from "convex/values";

/**
 * Single source of truth for the union of AI intents accepted by the
 * server. Both `ai/quota.ts` (usage accounting) and `ai/rewrite.ts`
 * (the action itself) validate against this — keeping them in one
 * place means a new intent gets added everywhere or nowhere.
 *
 * The streaming httpAction in `ai/stream.ts` validates its raw HTTP
 * body against `REWRITE_INTENTS`, derived from the validator below.
 */

/**
 * Rewrite-only intents. Every entry here MUST have a matching
 * `promptIdForRewriteIntent` case in `ai/prompts.ts`.
 */
export const rewriteIntentLiteral = v.union(
  v.literal("improve"),
  v.literal("rewrite"),
  v.literal("fix"),
  v.literal("shorten"),
  v.literal("expand"),
  v.literal("tone"),
  v.literal("ask"),
  v.literal("continue"),
  v.literal("outline"),
  v.literal("humanize"),
  v.literal("simplify"),
  v.literal("formalize"),
  v.literal("professional"),
  v.literal("creative"),
  v.literal("introduction"),
  v.literal("conclusion"),
  v.literal("title"),
  v.literal("abstract"),
);

/** Plain-array form of `rewriteIntentLiteral` for raw-body checks. */
export const REWRITE_INTENTS = rewriteIntentLiteral.members.map((m) => m.value);

/** Max length of the free-form `hint` on rewrite requests. */
export const MAX_HINT_CHARS = 500;

/**
 * Rewrite intents plus the "chat" pseudo-intent that the AI
 * Assistant panel uses. `chat` doesn't map to a rewrite prompt id;
 * `promptIdForRewriteIntent` will throw if called with it.
 */
export const intentLiteral = v.union(
  rewriteIntentLiteral,
  v.literal("chat"),
);

export type Intent = Infer<typeof intentLiteral>;

/** Prepaid credits per AI action by tier (see convex/credits.ts).
 *  Premium ≈ 3× standard, matching the plans' small/large quota ratio.
 *  Lives here so the website can import it. */
export const CREDIT_COST = { small: 1, large: 3 } as const;

/** Every AI feature, as logged in aiRequests.feature and keyed in a
 *  plan's `featureModels`. Rewrite intents are features themselves. */
export const AI_FEATURES = [
  ...REWRITE_INTENTS,
  "grammar",
  "chat",
  "project-outline",
  "project-section",
  "project-evidence",
  "project-review",
  "claim-evidence",
  "claim-detect",
  "ai-check",
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
