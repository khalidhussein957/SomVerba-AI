"use node";

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { getAuthUserId } from "@convex-dev/auth/server";
import OpenAI from "openai";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { httpAction } from "../_generated/server";
import { estimateCostMicroUsd } from "./pricing";
import {
  classifyProviderError,
  friendlyErrorMessage,
} from "./providers";

/**
 * SSE streaming endpoint for chat replies. Same wire protocol as
 * /ai/rewrite/stream:
 *   data: {"chunk":"partial"}\n\n
 *   ...
 *   data: {"done":true,"model":"...","inputTokens":N,"outputTokens":M}\n\n
 * or a single {"error":"..."} frame on failure.
 *
 * User turn is persisted BEFORE we open the upstream stream so it
 * survives a mid-stream client disconnect. Assistant turn is
 * appended once the stream finalizes. aiRequests is logged on both
 * paths (success + error) so admin visibility matches the rewrite
 * flow.
 */

const CHAT_SYSTEM = `You are SomVerba's writing assistant. Help the user think through, outline, and improve their writing. Prefer concise, actionable replies. When you propose a rewrite, present the option, not a lecture. Never fabricate citations or facts.`;

export const chatStream = httpAction(async (ctx, request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  const userId = await getAuthUserId(ctx);
  if (userId === null) return jsonError(401, "Not authenticated");

  let body: { conversationId?: unknown; userMessage?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body");
  }
  const conversationId =
    typeof body.conversationId === "string"
      ? (body.conversationId as Id<"conversations">)
      : null;
  const userMessage =
    typeof body.userMessage === "string" ? body.userMessage : "";
  if (conversationId === null) return jsonError(400, "conversationId required");
  const trimmed = userMessage.trim();
  if (trimmed.length === 0) return jsonError(400, "Message is empty");

  // Reserve a chat quota slot (fails fast on quota overrun).
  let gate: { model: string; tier: "small" | "large"; planKey: string };
  try {
    gate = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: trimmed.length,
      intent: "chat",
    });
  } catch (err) {
    return jsonError(
      429,
      err instanceof Error ? err.message : "Quota check failed",
    );
  }

  // Persist the user turn first so it doesn't disappear on a
  // mid-stream disconnect. Failure here is fatal (the whole request
  // aborts) — no point streaming a reply we can't record against.
  try {
    await ctx.runMutation(internal.chat.appendUserMessage, {
      conversationId,
      userId,
      content: trimmed,
    });
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : "Failed");
  }

  // Assemble history + context preamble.
  const messages: Array<{ role: "user" | "assistant"; content: string }> =
    await ctx.runQuery(internal.chat.listMessagesForAction, {
      conversationId,
      userId,
    });
  const trimmedHistory = messages.length > 20 ? messages.slice(-20) : messages;

  const contextPreamble: string = await ctx.runQuery(
    internal.aiContext.buildPreambleForUser,
    { userId },
  );
  const start = Date.now();

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const push = (payload: object) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
        );
      };

      let accumulated = "";
      let inputTokens = 0;
      let outputTokens = 0;
      try {
        const iter = openStream({
          model: gate.model,
          system: contextPreamble + CHAT_SYSTEM,
          history: trimmedHistory,
        });
        for await (const chunk of iter.chunks) {
          accumulated += chunk;
          push({ chunk });
        }
        const final = await iter.finalize();
        inputTokens = final.inputTokens;
        outputTokens = final.outputTokens;
        const latencyMs = Date.now() - start;

        await ctx.runMutation(internal.chat.appendAssistantMessage, {
          conversationId,
          userId,
          content: accumulated,
          model: final.model,
          inputTokens,
          outputTokens,
        });
        await ctx.runMutation(internal.ai.log.logRequest, {
          userId,
          feature: "chat",
          model: final.model,
          tier: gate.tier,
          inputTokens,
          outputTokens,
          latencyMs,
          status: "success",
          costMicroUsd: estimateCostMicroUsd(
            final.model,
            inputTokens,
            outputTokens,
          ),
        });
        push({
          done: true,
          model: final.model,
          inputTokens,
          outputTokens,
          latencyMs,
        });
      } catch (err) {
        const latencyMs = Date.now() - start;
        const kind = classifyProviderError(err);
        const raw = err instanceof Error ? err.message : String(err);
        await ctx
          .runMutation(internal.ai.quota.refund, {
            userId,
            tier: gate.tier,
          })
          .catch(() => {
            /* best-effort */
          });
        await ctx
          .runMutation(internal.ai.log.logRequest, {
            userId,
            feature: "chat",
            model: gate.model,
            tier: gate.tier,
            inputTokens: 0,
            outputTokens: 0,
            latencyMs,
            status: "error",
            errorMessage: raw.slice(0, 500),
          })
          .catch(() => {
            /* best-effort */
          });
        push({ error: friendlyErrorMessage(kind) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...corsHeaders(),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
});

// ─── Provider streaming with multi-turn history ─────────────────────
// Similar shape to providers.generateTextStream but takes chat history
// instead of a single {system, prompt} pair. Kept inline (rather than
// widening providers.ts) since chat's message-array format is a chat-
// specific concern.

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

function openStream(args: {
  model: string;
  system: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
}): {
  chunks: AsyncIterable<string>;
  finalize: () => Promise<{
    inputTokens: number;
    outputTokens: number;
    model: string;
  }>;
} {
  const provider = providerForModel(args.model);
  const apiKey = requireKey(provider);
  let inputTokens = 0;
  let outputTokens = 0;

  if (provider === "anthropic") {
    const client = new Anthropic({ apiKey });
    const stream = client.messages.stream({
      model: args.model,
      max_tokens: 1024,
      system: args.system,
      messages: args.history.map((m) => ({ role: m.role, content: m.content })),
    });
    async function* iterate() {
      for await (const event of stream) {
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          yield event.delta.text;
        }
      }
    }
    return {
      chunks: iterate(),
      finalize: async () => {
        const final = await stream.finalMessage();
        inputTokens = final.usage.input_tokens;
        outputTokens = final.usage.output_tokens;
        return { inputTokens, outputTokens, model: args.model };
      },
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

    async function* iterate() {
      const streamRes = await client.chat.completions.create({
        model: upstreamModel,
        max_completion_tokens: 1024,
        messages: [
          { role: "system", content: args.system },
          ...args.history.map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
          })),
        ],
        stream: true,
        stream_options: { include_usage: true },
      });
      for await (const chunk of streamRes) {
        const usage = chunk.usage;
        if (usage) {
          inputTokens = usage.prompt_tokens ?? 0;
          outputTokens = usage.completion_tokens ?? 0;
        }
        const delta = chunk.choices[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          yield delta;
        }
      }
    }
    return {
      chunks: iterate(),
      finalize: async () => ({ inputTokens, outputTokens, model: args.model }),
    };
  }

  // gemini
  const client = new GoogleGenAI({ apiKey });
  const contents = args.history.map((m) => ({
    role: m.role === "assistant" ? "model" : ("user" as const),
    parts: [{ text: m.content }],
  }));
  async function* iterate() {
    const streamRes = await client.models.generateContentStream({
      model: args.model,
      contents,
      config: {
        systemInstruction: args.system,
        maxOutputTokens: 1024,
      },
    });
    for await (const chunk of streamRes) {
      const delta = chunk.text ?? "";
      const usage = chunk.usageMetadata;
      if (usage) {
        inputTokens = usage.promptTokenCount ?? inputTokens;
        outputTokens = usage.candidatesTokenCount ?? outputTokens;
      }
      if (delta.length > 0) yield delta;
    }
  }
  return {
    chunks: iterate(),
    finalize: async () => ({ inputTokens, outputTokens, model: args.model }),
  };
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...corsHeaders(), "Content-Type": "application/json" },
  });
}
