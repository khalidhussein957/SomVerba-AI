import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import { buildContextPreamble } from "./ai/context";

/**
 * Default-runtime wrapper around ai/context.ts::buildContextPreamble.
 * The Node-runtime rewrite / chat / grammar actions can't touch
 * `ctx.db` directly, so they call this via `runQuery` to assemble
 * the context preamble in one round-trip.
 *
 * Kept separate from ai/context.ts so the pure helper can stay
 * runtime-agnostic (used inline by mutations too, if needed).
 */
export const buildPreambleForUser = internalQuery({
  args: {
    userId: v.id("users"),
    documentId: v.optional(v.id("documents")),
    workspaceId: v.optional(v.id("workspaces")),
    includeResearch: v.optional(v.boolean()),
    documentContextChars: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    return await buildContextPreamble(ctx, args.userId, {
      documentId: args.documentId,
      workspaceId: args.workspaceId,
      includeResearch: args.includeResearch,
      documentContextChars: args.documentContextChars,
    });
  },
});
