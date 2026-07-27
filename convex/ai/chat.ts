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
} from "./providers";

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

const messageArg = v.object({
  role: v.union(v.literal("user"), v.literal("assistant")),
  content: v.string(),
});

export const send = action({
  args: {
    conversationId: v.id("conversations"),
    userMessage: v.string(),
    // Optional passthrough of the current history if the client already
    // has it — saves a round-trip. Otherwise we fetch server-side.
    history: v.optional(v.array(messageArg)),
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

    // Reserve quota against the "ask" intent since chat is
    // conversational instruction. checkAndConsume picks the small-tier
    // model per plan config; chat doesn't need premium.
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
    // provider call fails or the client navigates away.
    await ctx.runMutation(internal.chat.appendUserMessage, {
      conversationId: args.conversationId,
      userId,
      content: trimmed,
    });

    // Assemble the chat history. Client passthrough beats a DB read.
    // We cap at the last 20 turns to keep the prompt cost bounded.
    let history: Array<{ role: "user" | "assistant"; content: string }>;
    if (args.history !== undefined) {
      history = args.history;
    } else {
      const messages: Array<{ role: "user" | "assistant"; content: string }> =
        await ctx.runQuery(internal.chat.listMessagesForAction, {
          conversationId: args.conversationId,
          userId,
        });
      history = messages;
    }
    // Include the just-appended user message in case the client passed
    // stale history.
    if (history[history.length - 1]?.content !== trimmed) {
      history = [...history, { role: "user" as const, content: trimmed }];
    }
    // Trim to last 20 to bound cost.
    if (history.length > 20) history = history.slice(-20);

    // Attach the caller's writing profile + workspace-level prompt to
    // the chat system message so the assistant knows who it's talking
    // to. Workspace context isn't tied to a specific doc here — chat
    // is a global surface — so we only pass userId.
    const contextPreamble = await ctx.runQuery(
      internal.aiContext.buildPreambleForUser,
      { userId },
    );

    const start = Date.now();
    try {
      const result = await chat({
        model: gate.model,
        system: contextPreamble + CHAT_SYSTEM,
        history,
      });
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
      maxOutputTokens: 1024,
    },
  });
  const text = (response.text ?? "").trim();
  return {
    text,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    model: args.model,
  };
}

type Provider = "anthropic" | "openai" | "gemini" | "openrouter";

function providerForModel(model: string): Provider {
  if (model.startsWith("openrouter/")) return "openrouter";
  const m = model.toLowerCase();
  if (m.startsWith("claude")) return "anthropic";
  if (m.startsWith("gemini")) return "gemini";
  if (
    m.startsWith("gpt") ||
    m.startsWith("o1") ||
    m.startsWith("o3") ||
    m.startsWith("o4") ||
    m.startsWith("chatgpt")
  )
    return "openai";
  throw new Error(`Unknown model prefix: "${model}"`);
}

function requireKey(provider: Provider): string {
  const envName =
    provider === "anthropic"
      ? "ANTHROPIC_API_KEY"
      : provider === "openai"
        ? "OPENAI_API_KEY"
        : provider === "gemini"
          ? "GEMINI_API_KEY"
          : "OPENROUTER_API_KEY";
  const value = process.env[envName];
  if (!value) throw new Error(`${envName} is not set`);
  return value;
}

