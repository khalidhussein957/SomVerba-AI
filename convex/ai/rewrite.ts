"use node";

import { ConvexError, v } from "convex/values";
import { action } from "../_generated/server";
import {
  MAX_HINT_CHARS,
  rewriteIntentLiteral as intentLiteral,
} from "./intents";
import { resolveAiUser, startAiRun } from "./pipeline";
import { getPrompt, promptIdForRewriteIntent } from "./prompts";
import { generateTextWithFallback } from "./providers";
// Prompts live in convex/ai/prompts.ts under versioned ids
// ("rewrite.improve.v1", etc.) so we can bump versions without
// touching this file and log which template produced each output.

export const run = action({
  args: {
    text: v.string(),
    intent: intentLiteral,
    hint: v.optional(v.string()),
    extensionToken: v.optional(v.string()),
    // Optional context anchors. When present, the server pulls the
    // caller's writing profile + workspace system prompt + surrounding
    // document text and prepends them to the base SYSTEM message so
    // the model's output is aware of who's writing, in which project,
    // and what surrounds the selection.
    documentId: v.optional(v.id("documents")),
    workspaceId: v.optional(v.id("workspaces")),
    includeResearch: v.optional(v.boolean()),
  },
  returns: v.object({
    text: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    model: v.string(),
    tier: v.union(v.literal("small"), v.literal("large")),
    planKey: v.string(),
    latencyMs: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await resolveAiUser(ctx, args.extensionToken);
    const text = args.text;
    if (text.trim().length === 0) {
      throw new ConvexError("Selected text is empty");
    }
    if (args.hint !== undefined && args.hint.length > MAX_HINT_CHARS) {
      throw new ConvexError(`Hint too long (${MAX_HINT_CHARS} char cap)`);
    }

    const prompt = getPrompt(promptIdForRewriteIntent(args.intent));
    const run = await startAiRun(ctx, {
      userId,
      feature: args.intent,
      intent: args.intent,
      textLength: text.length,
      documentId: args.documentId,
      workspaceId: args.workspaceId,
      prompt,
      // Extension callers have no document anchors. Continue already
      // sends the tail of the doc as its input, so skip doc context.
      context:
        args.extensionToken === undefined && {
          includeResearch: args.includeResearch ?? false,
          documentContextChars: args.intent === "continue" ? 0 : undefined,
        },
    });

    let result;
    try {
      result = await generateTextWithFallback({
        system: run.preamble + prompt.system,
        prompt: prompt.user(text, args.hint),
        model: run.model,
        planKey: run.planKey,
        maxTokens:
          args.intent === "expand" || args.intent === "outline" ? 2000 : 1024,
      });
    } catch (err) {
      throw await run.fail(err);
    }
    const latencyMs = await run.succeed(result, result.attempts);
    return {
      text: result.text,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      model: result.model,
      tier: run.tier,
      planKey: run.planKey,
      latencyMs,
    };
  },
});
