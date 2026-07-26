"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action } from "../_generated/server";
import { generateText } from "./providers";

/** Hard cap on how much text we'll send to the model in one call. */
const MAX_INPUT_CHARS = 8000;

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

/**
 * Single entry point for every AI writing action. Accepts either a Convex
 * Auth session (web) or an extension token (browser extension).
 */
export const run = action({
  args: {
    text: v.string(),
    intent: intentLiteral,
    hint: v.optional(v.string()),
    /** Extension token if the caller is the popup, else omit. */
    extensionToken: v.optional(v.string()),
  },
  returns: v.object({
    text: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    model: v.string(),
    latencyMs: v.number(),
  }),
  handler: async (ctx, args) => {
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

    await ctx.runMutation(internal.ai.log.checkLimit, { userId });

    const text = args.text.slice(0, MAX_INPUT_CHARS);
    if (text.trim().length === 0) {
      throw new Error("Selected text is empty");
    }
    const prompt = PROMPTS[args.intent];

    const start = Date.now();
    try {
      const result = await generateText({
        system: prompt.system,
        prompt: prompt.user(text, args.hint),
        maxTokens: args.intent === "expand" ? 1500 : 1024,
      });
      const latencyMs = Date.now() - start;

      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        feature: args.intent,
        model: result.model,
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
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const message = err instanceof Error ? err.message : String(err);
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        feature: args.intent,
        model: "unknown",
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        status: "error",
        errorMessage: message.slice(0, 500),
      });
      throw err;
    }
  },
});
