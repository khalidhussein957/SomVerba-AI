"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { startAiRun } from "./pipeline";
import { CHAT_SYSTEM } from "./prompts";
import { generateTextWithFallback } from "./providers";
import type { ChatMessage } from "./providerStreams";

/**
 * Chat action for the AI Assistant surface. Unlike `rewrite.run`,
 * which operates on a single snippet, chat maintains an ordered
 * message history per conversation. Full history is fetched from the
 * `chatMessages` table and sent to the model on every turn so context
 * survives page reloads.
 *
 * Model resolution reuses the plan's small-tier model (chat is
 * cheap; premium tier is reserved for rewrites). Quota gate is the
 * same rateLimiter + monthly counters used by rewrite.
 */

export const send = action({
  args: {
    conversationId: v.id("conversations"),
    userMessage: v.string(),
  },
  returns: v.object({
    reply: v.string(),
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    latencyMs: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");

    const trimmed = args.userMessage.trim();
    if (trimmed.length === 0) throw new ConvexError("Message is empty");

    // Chat is a global surface: the preamble carries the writing
    // profile only, no document or workspace anchor.
    const run = await startAiRun(ctx, {
      userId,
      feature: "chat",
      intent: "chat",
      textLength: trimmed.length,
      context: {},
    });

    let history: ChatMessage[];
    let result;
    try {
      // Persist the user's turn first so it survives a provider failure
      // or navigation, then load the last 20 turns from the DB — never
      // from the client.
      await ctx.runMutation(internal.chat.appendUserMessage, {
        conversationId: args.conversationId,
        userId,
        content: trimmed,
      });
      history = await ctx.runQuery(internal.chat.listMessagesForAction, {
        conversationId: args.conversationId,
        userId,
      });
      result = await generateTextWithFallback({
        system: run.preamble + CHAT_SYSTEM,
        messages: history,
        model: run.model,
        planKey: run.planKey,
        maxTokens: 1024,
      });
    } catch (err) {
      throw await run.fail(err);
    }

    const latencyMs = await run.succeed(result, result.attempts);
    await ctx.runMutation(internal.chat.appendAssistantMessage, {
      conversationId: args.conversationId,
      userId,
      content: result.text,
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    });
    return {
      reply: result.text,
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs,
    };
  },
});
