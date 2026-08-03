import { v } from "convex/values";

/**
 * Single source of truth for the union of AI intents accepted by the
 * server. Both `ai/quota.ts` (usage accounting) and `ai/rewrite.ts`
 * (the action itself) validate against this — keeping them in one
 * place means a new intent gets added everywhere or nowhere.
 *
 * The streaming httpAction in `ai/stream.ts` has its own copy of the
 * *rewrite* subset (no "chat") because it consumes a raw HTTP body,
 * not a Convex validator. Update both when adding a rewrite intent.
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

/**
 * Rewrite intents plus the "chat" pseudo-intent that the AI
 * Assistant panel uses. `chat` doesn't map to a rewrite prompt id;
 * `promptIdForRewriteIntent` will throw if called with it.
 */
export const intentLiteral = v.union(
  rewriteIntentLiteral,
  v.literal("chat"),
);
