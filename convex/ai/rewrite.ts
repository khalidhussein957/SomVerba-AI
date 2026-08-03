"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action } from "../_generated/server";
import { estimateCostMicroUsd } from "./pricing";
import { getPrompt, promptIdForRewriteIntent } from "./prompts";
import {
  classifyProviderError,
  friendlyErrorMessage,
  generateTextWithFallback,
  type FallbackAttempt,
} from "./providers";

const intentLiteral = v.union(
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
);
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
    // Resolve caller: session or extension token.
    let userId: Id<"users"> | null = null;
    if (args.extensionToken) {
      userId = await ctx.runQuery(internal.extension.getUserIdByToken, {
        token: args.extensionToken,
        now: Date.now(),
      });
    } else {
      userId = await getAuthUserId(ctx);
    }
    if (userId === null) throw new Error("Not authenticated");

    const text = args.text;
    if (text.trim().length === 0) {
      throw new Error("Selected text is empty");
    }

    // Quota check reserves a slot and picks a model in one transaction.
    // Annotated to break a TS circularity through `internal.*`.
    const gate: {
      model: string;
      tier: "small" | "large";
      planKey: string;
    } = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: text.length,
      intent: args.intent,
    });
    const { model, tier, planKey } = gate;

    const prompt = getPrompt(promptIdForRewriteIntent(args.intent));

    // Assemble the context preamble server-side (writing profile +
    // workspace system prompt + surrounding doc text + research
    // sources). Empty string when nothing's configured, so the base
    // SYSTEM message stays the fast path. Skipped for extension
    // callers since they have no document context anyway.
    let contextPreamble = "";
    if (args.extensionToken === undefined) {
      contextPreamble = await ctx.runQuery(
        internal.aiContext.buildPreambleForUser,
        {
          userId,
          documentId: args.documentId,
          workspaceId: args.workspaceId,
          includeResearch: args.includeResearch ?? false,
          // Continue already sends the tail of the doc as its prompt
          // input — repeating it via the context preamble wastes
          // tokens without helping the model.
          documentContextChars:
            args.intent === "continue" ? 0 : undefined,
        },
      );
    }

    const start = Date.now();
    try {
      const result = await generateTextWithFallback({
        system: contextPreamble + prompt.system,
        prompt: prompt.user(text, args.hint),
        model,
        maxTokens:
          args.intent === "expand" || args.intent === "outline" ? 2000 : 1024,
      });
      const latencyMs = Date.now() - start;

      // Log any failed primaries so admin sees the raw upstream error
      // (e.g. OpenRouter 402) even when the request ultimately succeeded.
      for (const attempt of result.attempts) {
        await ctx.runMutation(internal.ai.log.logRequest, {
          userId,
          feature: args.intent,
          model: attempt.model,
          tier,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: 0,
          status: "error",
          errorMessage: `${attempt.kind}: ${attempt.message}`.slice(0, 500),
          promptId: prompt.id,
          promptVersion: prompt.version,
        });
      }

      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        feature: args.intent,
        model: result.model,
        tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
        status: "success",
        promptId: prompt.id,
        promptVersion: prompt.version,
        costMicroUsd: estimateCostMicroUsd(
          result.model,
          result.inputTokens,
          result.outputTokens,
        ),
      });

      return {
        text: result.text,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        model: result.model,
        tier,
        planKey,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const attempts =
        (err as { attempts?: FallbackAttempt[] }).attempts ?? [];
      const primaryKind = classifyProviderError(err);
      // Refund the reserved counter so a provider error doesn't burn quota.
      await ctx.runMutation(internal.ai.quota.refund, { userId, tier });
      if (attempts.length > 0) {
        for (const attempt of attempts) {
          await ctx.runMutation(internal.ai.log.logRequest, {
            userId,
            feature: args.intent,
            model: attempt.model,
            tier,
            inputTokens: 0,
            outputTokens: 0,
            latencyMs: 0,
            status: "error",
            errorMessage: `${attempt.kind}: ${attempt.message}`.slice(0, 500),
            promptId: prompt.id,
            promptVersion: prompt.version,
          });
        }
      } else {
        const raw = err instanceof Error ? err.message : String(err);
        await ctx.runMutation(internal.ai.log.logRequest, {
          userId,
          feature: args.intent,
          model,
          tier,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs,
          status: "error",
          errorMessage: raw.slice(0, 500),
          promptId: prompt.id,
          promptVersion: prompt.version,
        });
      }
      throw new Error(friendlyErrorMessage(primaryKind));
    }
  },
});
