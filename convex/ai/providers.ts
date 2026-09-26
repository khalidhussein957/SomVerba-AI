"use node";

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import {
  classifyProviderError,
  friendlyErrorMessage,
  type ProviderFailureKind,
} from "./providerErrors";
import {
  geminiGenerationConfig,
  geminiOutputTokens,
  PROVIDER_KEY_ENV,
  providerForModel,
  requireKey,
  type Provider,
} from "./providerStreams";

/**
 * Provider-neutral text-generation shim.
 *
 * Model name routes to the backend:
 *
 *   claude-*                                -> Anthropic
 *   gpt-*, o1-*, o3-*, o4-*, chatgpt-*      -> OpenAI
 *   gemini-*                                -> Google Gemini
 *   openrouter/<vendor>/<model>             -> OpenRouter (proxy for many)
 *
 * OpenRouter uses OpenAI's SDK with a different base URL, so the same
 * request shape works. The `openrouter/` prefix is stripped before it's
 * sent upstream — the real model name is what OpenRouter expects, e.g.
 * `anthropic/claude-3.5-sonnet` or `google/gemini-2.0-flash`.
 *
 * Set the corresponding key on the Convex deployment:
 *   npx convex env set ANTHROPIC_API_KEY    sk-ant-...
 *   npx convex env set OPENAI_API_KEY       sk-...
 *   npx convex env set GEMINI_API_KEY       AIza...
 *   npx convex env set OPENROUTER_API_KEY   sk-or-v1-...
 *
 * Optional deployment-wide default (used when a caller doesn't specify a
 * model AND no plan overrides). Defaults to OpenRouter's cheapest Gemini
 * tier so a deployment with only OPENROUTER_API_KEY set works out of the
 * box. Free plan uses OpenRouter, Pro/Academic plans use Gemini direct.
 *   npx convex env set AI_DEFAULT_MODEL     openrouter/google/gemini-2.5-flash-lite
 *
 * Routing (`providerForModel`, `requireKey`) and error classification
 * live in the default-runtime providerStreams.ts / providerErrors.ts so
 * the streaming httpActions share them.
 */

const HARDCODED_DEFAULT_MODEL = "openrouter/google/gemini-2.5-flash-lite";

export type GenerateResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
  provider: Provider;
};

/**
 * Build an ordered list of fallback models to try when the requested
 * one fails. Only includes providers with an API key configured, skips
 * the primary provider on `credit`/`auth` failures (same account won't
 * suddenly succeed on a different model), and dedupes against the
 * primary. Order is roughly cheap→premium so we don't burn budget.
 * Zero-cost `:free` models are only a fallback for the free plan —
 * paying users never silently drop to them.
 */
function fallbackChain(
  primary: string,
  skipProvider: Provider | null,
  planKey: string,
): string[] {
  const candidates: string[] = [
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
    "openrouter/google/gemini-2.5-flash-lite",
    "openrouter/meta-llama/llama-3.3-8b-instruct:free",
    "gpt-4o-mini",
    "claude-haiku-4-5-20251001",
  ];
  const seen = new Set<string>([primary]);
  const out: string[] = [];
  for (const c of candidates) {
    if (seen.has(c)) continue;
    if (c.endsWith(":free") && planKey !== "free") continue;
    const p = safeProviderForModel(c);
    if (!p) continue;
    if (skipProvider && p === skipProvider) continue;
    if (!process.env[PROVIDER_KEY_ENV[p]]) continue;
    seen.add(c);
    out.push(c);
  }
  return out;
}

function safeProviderForModel(model: string): Provider | null {
  try {
    return providerForModel(model);
  } catch {
    return null;
  }
}

export type FallbackAttempt = {
  model: string;
  kind: ProviderFailureKind;
  message: string;
};

/**
 * Same signature as generateText but transparently falls through to
 * other providers on failure. `attempts` is populated with each failed
 * try so the caller can log the whole chain for admin visibility.
 */
export async function generateTextWithFallback(args: {
  system: string;
  prompt: string;
  maxTokens?: number;
  model?: string;
  // Caller's plan; gates which fallback models are allowed.
  planKey: string;
}): Promise<GenerateResult & { attempts: FallbackAttempt[] }> {
  const primary =
    args.model ?? process.env.AI_DEFAULT_MODEL ?? HARDCODED_DEFAULT_MODEL;
  const attempts: FallbackAttempt[] = [];
  try {
    const res = await generateText({ ...args, model: primary });
    return { ...res, attempts };
  } catch (err) {
    const kind = classifyProviderError(err);
    const message = err instanceof Error ? err.message : String(err);
    attempts.push({ model: primary, kind, message });
    // On credit/auth failures the same provider will keep failing until
    // the human ops fixes it, so skip that provider entirely.
    const skipProvider =
      kind === "credit" || kind === "auth"
        ? safeProviderForModel(primary)
        : null;
    const chain = fallbackChain(primary, skipProvider, args.planKey);
    for (const fallbackModel of chain) {
      try {
        const res = await generateText({ ...args, model: fallbackModel });
        return { ...res, attempts };
      } catch (err2) {
        const k2 = classifyProviderError(err2);
        attempts.push({
          model: fallbackModel,
          kind: k2,
          message: err2 instanceof Error ? err2.message : String(err2),
        });
      }
    }
    // Exhausted fallbacks — throw a *friendly* error, with the original
    // chain attached for the caller to log.
    const wrapper = new Error(friendlyErrorMessage(kind)) as Error & {
      attempts: FallbackAttempt[];
      kind: ProviderFailureKind;
    };
    wrapper.attempts = attempts;
    wrapper.kind = kind;
    throw wrapper;
  }
}

/**
 * Streaming counterpart to `generateText`. Yields text chunks as they
 * arrive from the provider so the client can render tokens live. The
 * final async return value carries token counts + model metadata so
 * the caller can log a proper aiRequests row after the stream closes.
 *
 * All four providers expose streaming through their official SDKs;
 * this wrapper normalizes each into the same
 * AsyncIterable<string>-with-final-metadata shape.
 */
export type StreamResult = {
  chunks: AsyncIterable<string>;
  finalize: () => Promise<{
    text: string;
    inputTokens: number;
    outputTokens: number;
    model: string;
    provider: Provider;
  }>;
};

export async function generateTextStream(args: {
  system: string;
  prompt: string;
  maxTokens?: number;
  model?: string;
}): Promise<StreamResult> {
  const model =
    args.model ?? process.env.AI_DEFAULT_MODEL ?? HARDCODED_DEFAULT_MODEL;
  const maxTokens = args.maxTokens ?? 1024;
  const provider = providerForModel(model);
  const apiKey = requireKey(provider);
  let text = "";
  let inputTokens = 0;
  let outputTokens = 0;

  if (provider === "anthropic") {
    const client = new Anthropic({ apiKey });
    const stream = client.messages.stream({
      model,
      max_tokens: maxTokens,
      system: args.system,
      messages: [{ role: "user", content: args.prompt }],
    });
    async function* iterate() {
      for await (const event of stream) {
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          text += event.delta.text;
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
        return { text, inputTokens, outputTokens, model, provider };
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
      provider === "openrouter" ? model.slice("openrouter/".length) : model;
    const stream = await client.chat.completions.create({
      model: upstreamModel,
      max_completion_tokens: maxTokens,
      messages: [
        { role: "system", content: args.system },
        { role: "user", content: args.prompt },
      ],
      stream: true,
      stream_options: { include_usage: true },
    });
    async function* iterate() {
      for await (const chunk of stream) {
        const usage = chunk.usage;
        if (usage) {
          inputTokens = usage.prompt_tokens ?? 0;
          outputTokens = usage.completion_tokens ?? 0;
        }
        const delta = chunk.choices[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          text += delta;
          yield delta;
        }
      }
    }
    return {
      chunks: iterate(),
      finalize: async () => ({
        text,
        inputTokens,
        outputTokens,
        model,
        provider,
      }),
    };
  }

  // gemini
  const client = new GoogleGenAI({ apiKey });
  const stream = await client.models.generateContentStream({
    model,
    contents: [{ role: "user", parts: [{ text: args.prompt }] }],
    config: {
      systemInstruction: args.system,
      ...geminiGenerationConfig(model, maxTokens),
    },
  });
  async function* iterate() {
    for await (const chunk of stream) {
      const delta = chunk.text ?? "";
      const usage = chunk.usageMetadata;
      if (usage) {
        inputTokens = usage.promptTokenCount ?? inputTokens;
        outputTokens = geminiOutputTokens(usage) ?? outputTokens;
      }
      if (delta.length > 0) {
        text += delta;
        yield delta;
      }
    }
  }
  return {
    chunks: iterate(),
    finalize: async () => ({
      text,
      inputTokens,
      outputTokens,
      model,
      provider,
    }),
  };
}

export async function generateText(args: {
  system: string;
  prompt: string;
  maxTokens?: number;
  model?: string;
}): Promise<GenerateResult> {
  const model =
    args.model ?? process.env.AI_DEFAULT_MODEL ?? HARDCODED_DEFAULT_MODEL;
  const maxTokens = args.maxTokens ?? 1024;
  const provider = providerForModel(model);
  const apiKey = requireKey(provider);

  if (provider === "anthropic") {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model,
      max_tokens: maxTokens,
      system: args.system,
      messages: [{ role: "user", content: args.prompt }],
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
      model,
      provider,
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
        ? model.slice("openrouter/".length)
        : model;
    const response = await client.chat.completions.create({
      model: upstreamModel,
      max_completion_tokens: maxTokens,
      messages: [
        { role: "system", content: args.system },
        { role: "user", content: args.prompt },
      ],
    });
    const text = (response.choices[0]?.message?.content ?? "").trim();
    return {
      text,
      inputTokens: response.usage?.prompt_tokens ?? 0,
      outputTokens: response.usage?.completion_tokens ?? 0,
      model,
      provider,
    };
  }

  // gemini
  const client = new GoogleGenAI({ apiKey });
  const response = await client.models.generateContent({
    model,
    contents: [{ role: "user", parts: [{ text: args.prompt }] }],
    config: {
      systemInstruction: args.system,
      ...geminiGenerationConfig(model, maxTokens),
    },
  });
  const text = (response.text ?? "").trim();
  return {
    text,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: geminiOutputTokens(response.usageMetadata) ?? 0,
    model,
    provider,
  };
}
