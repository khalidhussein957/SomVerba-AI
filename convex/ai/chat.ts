"use node";

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import OpenAI from "openai";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { estimateCostMicroUsd } from "./pricing";
import {
  classifyProviderError,
  friendlyErrorMessage,
} from "./providerErrors";
import {
  geminiGenerationConfig,
  geminiOutputTokens,
  providerForModel,
  requireKey,
} from "./providerStreams";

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

const CHAT_SYSTEM = `You are SomVerba's writing assistant. Help the user think through, outline, and improve their writing. Prefer concise, actionable replies. When you propose a rewrite, present the option, not a lecture. Never fabricate citations or facts.`;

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
    if (userId === null) throw new Error("Not authenticated");

    const trimmed = args.userMessage.trim();
    if (trimmed.length === 0) throw new Error("Message is empty");

    // Attach the caller's writing profile + workspace-level prompt to
    // the chat system message so the assistant knows who it's talking
    // to. Workspace context isn't tied to a specific doc here — chat
    // is a global surface — so we only pass userId. Read before the
    // quota reservation so a failure here can't burn a slot.
    const contextPreamble = await ctx.runQuery(
      internal.aiContext.buildPreambleForUser,
      { userId },
    );

    // Reserve quota against the "chat" intent. checkAndConsume picks
    // the small-tier model per plan config; chat doesn't need premium.
    const gate: {
      model: string;
      tier: "small" | "large";
      planKey: string;
    } = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: trimmed.length,
      intent: "chat",
    });

    // Persist the user's turn immediately so it survives if the
    // provider call fails or the client navigates away, then load the
    // last 20 turns (including this one) from the DB — never from the
    // client. Refund the slot if either step fails.
    let history: Array<{ role: "user" | "assistant"; content: string }>;
    try {
      await ctx.runMutation(internal.chat.appendUserMessage, {
        conversationId: args.conversationId,
        userId,
        content: trimmed,
      });
      history = await ctx.runQuery(internal.chat.listMessagesForAction, {
        conversationId: args.conversationId,
        userId,
      });
    } catch (err) {
      await ctx.runMutation(internal.ai.quota.refund, {
        userId,
        tier: gate.tier,
      });
      throw err;
    }

    const start = Date.now();
    // Set once the provider returned; later failures (DB / log writes)
    // must not refund the slot.
    let completed = false;
    try {
      const result = await chat({
        model: gate.model,
        system: contextPreamble + CHAT_SYSTEM,
        history,
      });
      completed = true;
      const latencyMs = Date.now() - start;

      await ctx.runMutation(internal.chat.appendAssistantMessage, {
        conversationId: args.conversationId,
        userId,
        content: result.text,
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
      });

      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        feature: "chat",
        model: result.model,
        tier: gate.tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
        status: "success",
        costMicroUsd: estimateCostMicroUsd(
          result.model,
          result.inputTokens,
          result.outputTokens,
        ),
      });

      return {
        reply: result.text,
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
      };
    } catch (err) {
      if (completed) throw err;
      const latencyMs = Date.now() - start;
      const kind = classifyProviderError(err);
      await ctx.runMutation(internal.ai.quota.refund, {
        userId,
        tier: gate.tier,
      });
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        feature: "chat",
        model: gate.model,
        tier: gate.tier,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        status: "error",
        errorMessage: (err instanceof Error ? err.message : String(err)).slice(
          0,
          500,
        ),
      });
      throw new Error(friendlyErrorMessage(kind));
    }
  },
});

// ─── Provider call with multi-turn history ───────────────────────────

async function chat(args: {
  model: string;
  system: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<{
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
}> {
  const provider = providerForModel(args.model);
  const apiKey = requireKey(provider);

  if (provider === "anthropic") {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: args.model,
      max_tokens: 1024,
      system: args.system,
      messages: args.history.map((m) => ({ role: m.role, content: m.content })),
    });
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    return {
      text,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      model: args.model,
    };
  }

  if (provider === "openai" || provider === "openrouter") {
    const client = new OpenAI(
      provider === "openrouter"
        ? {
            apiKey,
            baseURL: "https://openrouter.ai/api/v1",
            defaultHeaders: {
              "HTTP-Referer": "https://somverba.ai",
              "X-Title": "SomVerba AI",
            },
          }
        : { apiKey },
    );
    const upstreamModel =
      provider === "openrouter"
        ? args.model.slice("openrouter/".length)
        : args.model;
    const response = await client.chat.completions.create({
      model: upstreamModel,
      max_completion_tokens: 1024,
      messages: [
        { role: "system", content: args.system },
        ...args.history.map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        })),
      ],
    });
    const text = (response.choices[0]?.message?.content ?? "").trim();
    return {
      text,
      inputTokens: response.usage?.prompt_tokens ?? 0,
      outputTokens: response.usage?.completion_tokens ?? 0,
      model: args.model,
    };
  }

  // gemini
  const client = new GoogleGenAI({ apiKey });
  const contents = args.history.map((m) => ({
    role: m.role === "assistant" ? "model" : ("user" as const),
    parts: [{ text: m.content }],
  }));
  const response = await client.models.generateContent({
    model: args.model,
    contents,
    config: {
      systemInstruction: args.system,
      ...geminiGenerationConfig(args.model, 1024),
    },
  });
  const text = (response.text ?? "").trim();
  return {
    text,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: geminiOutputTokens(response.usageMetadata) ?? 0,
    model: args.model,
  };
}
