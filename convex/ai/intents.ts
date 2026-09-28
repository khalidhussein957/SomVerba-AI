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

/** Names users see for each feature (cost list, plan-gate errors). */
export const FEATURE_NAMES: Record<AiFeature, string> = {
  improve: "Improve",
  rewrite: "Rewrite",
  fix: "Fix",
  shorten: "Shorten",
  expand: "Expand",
  tone: "Change tone",
  ask: "Ask AI",
  continue: "Continue writing",
  outline: "Outline",
  humanize: "Humanize",
  simplify: "Simplify",
  formalize: "Formalize",
  professional: "Professional",
  creative: "Creative",
  introduction: "Introduction",
  conclusion: "Conclusion",
  title: "Title",
  abstract: "Abstract",
  grammar: "Grammar check",
  chat: "AI Assistant",
  "project-outline": "Project outline",
  "project-section": "Project section",
  "project-evidence": "Project evidence",
  "project-review": "Project review",
  "claim-evidence": "Find evidence",
  "claim-detect": "Detect claims",
  "ai-check": "AI check",
};

/** Default prepaid credits per credit-paid action (see convex/credits.ts);
 *  admins override per feature in the `creditCosts` table. */
export const DEFAULT_CREDIT_COSTS: Record<AiFeature, number> = {
  ...(Object.fromEntries(REWRITE_INTENTS.map((i) => [i, 1])) as Record<
    (typeof REWRITE_INTENTS)[number],
    number
  >),
  grammar: 1,
  chat: 1,
  "ai-check": 1,
  "claim-detect": 2,
  "claim-evidence": 3,
  "project-outline": 3,
  "project-section": 3,
  "project-evidence": 3,
  "project-review": 3,
};

/** A large-tier (long input) action costs this × the feature's cost. */
export const LARGE_TIER_MULTIPLIER = 3;
