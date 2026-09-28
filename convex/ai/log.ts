import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { requireResearchQuota } from "../billing/resourceQuota";
import { rateLimiter } from "../rateLimiter";
import { safeProviderForModel } from "./providerStreams";

/**
 * Default-runtime side of the AI stack. Every AI action calls in here to
 * (a) enforce per-user rate limits and (b) record a row in aiRequests.
 * Splitting these out lets `convex/ai/rewrite.ts` be a Node-runtime action
 * without dragging mutations along.
 */

export const logRequest = internalMutation({
  args: {
    userId: v.id("users"),
    feature: v.string(),
    model: v.string(),
    tier: v.optional(v.union(v.literal("small"), v.literal("large"))),
    inputTokens: v.number(),
    outputTokens: v.number(),
    latencyMs: v.number(),
    status: v.union(v.literal("success"), v.literal("error")),
    errorMessage: v.optional(v.string()),
    // Prompt version tracking so regressions correlate with a specific
    // template revision. Optional so pre-Phase-4 rows still validate.
    promptId: v.optional(v.string()),
    promptVersion: v.optional(v.number()),
    // Estimated cost in micro-USD, computed from per-model pricing
    // in convex/ai/pricing.ts. Optional for backwards compat.
    costMicroUsd: v.optional(v.number()),
    // Attributes usage to a workspace for team/institutional analytics.
    // documentId is only used to derive the workspace; it isn't stored.
    workspaceId: v.optional(v.id("workspaces")),
    documentId: v.optional(v.id("documents")),
    requestId: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    charged: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { documentId, ...args }) => {
    const workspaceId =
      args.workspaceId ??
      (documentId !== undefined
        ? (await ctx.db.get(documentId))?.workspaceId
        : undefined);
    await ctx.db.insert("aiRequests", {
      ...args,
      workspaceId,
      provider: safeProviderForModel(args.model) ?? undefined,
    });
    return null;
  },
});

export const checkLimit = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await rateLimiter.limit(ctx, "aiAction", { key: userId, throws: true });
    return null;
  },
});

/**
 * Rate-gate a research search. Called from ai/research.search
 * before we fan out to external providers so a runaway client
 * can't burn our polite-usage quotas on Crossref / OpenAlex / etc.
 *
 * Also enforces the plan-level monthly research query cap set in
 * `plans.monthlyResearchQueries` (Phase 7). Undefined on the plan =
 * unlimited.
 */
export const checkResearchLimit = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await rateLimiter.limit(ctx, "researchSearch", {
      key: userId,
      throws: true,
    });
    // Enforce plan-level monthly cap. Marker row goes in *after* the
    // check so a quota-hit request doesn't count toward next month's
    // usage. `feature: "research-search"` is the sentinel
    // `requireResearchQuota` looks for.
    await requireResearchQuota(ctx, userId);
    await ctx.db.insert("aiRequests", {
      userId,
      feature: "research-search",
      model: "n/a",
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 0,
      status: "success",
    });
    return null;
  },
});
