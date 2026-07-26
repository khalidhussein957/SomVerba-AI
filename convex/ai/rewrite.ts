"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action } from "../_generated/server";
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
);
type Intent = typeof intentLiteral.type;

const PROMPTS: Record<
  Intent,
  { system: string; user: (text: string, hint?: string) => string }
> = {
  improve: {
    system:
      "You are a precise writing editor. Return ONLY the improved text, with no preamble, no quotes, and no commentary.",
    user: (t) =>
      `Improve this text so it reads more clearly and confidently while keeping the author's voice and length:\n\n${t}`,
  },
  rewrite: {
    system:
      "You are a writing assistant. Return ONLY the rewritten text, with no preamble.",
    user: (t) =>
      `Rewrite this text in a fresh way while keeping the same meaning and length:\n\n${t}`,
  },
  fix: {
    system:
      "You are a copy editor. Return ONLY the corrected text. Do not paraphrase; only fix grammar, spelling, and punctuation.",
    user: (t) =>
      `Fix grammar, spelling, and punctuation without changing meaning or style:\n\n${t}`,
  },
  shorten: {
    system:
      "You are a writing assistant. Return ONLY the shortened text, with no preamble.",
    user: (t) =>
      `Shorten this text by 30-50% while keeping the key idea and tone:\n\n${t}`,
  },
  expand: {
    system:
      "You are a writing assistant. Return ONLY the expanded text, with no preamble.",
    user: (t) =>
      `Expand this text with a bit more supporting detail. Do not pad; add real substance:\n\n${t}`,
  },
  tone: {
    system:
      "You are a writing assistant. Return ONLY the tone-adjusted text, with no preamble.",
    user: (t, hint) =>
      `Rewrite this text with a ${hint || "professional"} tone, keeping meaning intact:\n\n${t}`,
  },
  ask: {
    system:
      "You are a writing assistant that applies the user's instruction to the given text. Return ONLY the resulting text.",
    user: (t, hint) =>
      `Instruction: ${hint || "Improve this"}\n\nText:\n\n${t}`,
  },
};

export const run = action({
  args: {
    text: v.string(),
    intent: intentLiteral,
    hint: v.optional(v.string()),
    extensionToken: v.optional(v.string()),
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

    const prompt = PROMPTS[args.intent];
    const start = Date.now();
    try {
      const result = await generateTextWithFallback({
        system: prompt.system,
        prompt: prompt.user(text, args.hint),
        model,
        maxTokens: args.intent === "expand" ? 1500 : 1024,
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
        });
      }
      throw new Error(friendlyErrorMessage(primaryKind));
    }
  },
});
