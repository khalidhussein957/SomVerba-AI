"use node";

import Anthropic from "@anthropic-ai/sdk";
import { type GenerateContentConfig, GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { classifyProviderError } from "./providerErrors";
import type { AiRun, FallbackAttempt } from "./pipeline";
import {
  geminiGenerationConfig,
  geminiOutputTokens,
  fakeReply,
  fallbackModels,
  HARDCODED_DEFAULT_MODEL,
  providerForModel,
  requireKey,
  type ChatMessage,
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

// Per-attempt cap so a hung provider falls through to the next model
// instead of holding the action until Convex's time limit.
const SDK_TIMEOUT_MS = 60_000;

export type GenerateResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
  provider: Provider;
};

/**
 * Same signature as generateText but transparently falls through to
 * other providers on failure. `attempts` is populated with each failed
 * try so the caller can log the whole chain for admin visibility.
 */
export async function generateTextWithFallback(args: {
  system: string;
  /** Single-turn input, or a full history via `messages`. */
  prompt?: string;
  messages?: ChatMessage[];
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
    for (const fallbackModel of fallbackModels(primary, err, args.planKey)) {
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
    // Exhausted fallbacks: rethrow the primary's error (its status and
    // text classify the failure for the user-facing message) with the
    // whole chain attached for the caller to log.
    throw Object.assign(
      err instanceof Error ? err : new Error(message),
      { attempts },
    );
  }
}

/**
 * Run a pipeline request through the fallback chain, then `finish`
 * (parse + save). Provider failure or a failed finish (unparseable
 * output, save error) refunds the slot — the user got nothing. Logged
 * as a success only once `finish` returned. Lives here, not in
 * pipeline.ts, because the provider SDKs need the Node runtime.
 */
export async function generateAndFinish<T = string>(
  run: AiRun,
  req: {
    system: string;
    prompt?: string;
    messages?: ChatMessage[];
    maxTokens: number;
  },
  finish: (text: string) => Promise<T> = async (text) => text as T,
): Promise<{ value: T; result: GenerateResult; latencyMs: number }> {
  let result;
  try {
    result = await generateTextWithFallback({
      ...req,
      system: run.preamble + req.system,
      model: run.model,
      planKey: run.planKey,
    });
  } catch (err) {
    throw await run.fail(err);
  }
  let value: T;
  try {
    value = await finish(result.text);
  } catch (err) {
    throw await run.fail(err, result);
  }
  const latencyMs = await run.succeed(result, result.attempts);
  return { value, result, latencyMs };
}

export async function generateText(args: {
  system: string;
  prompt?: string;
  messages?: ChatMessage[];
  maxTokens?: number;
  model?: string;
}): Promise<GenerateResult> {
  const model =
    args.model ?? process.env.AI_DEFAULT_MODEL ?? HARDCODED_DEFAULT_MODEL;
  const messages: ChatMessage[] =
    args.messages ?? [{ role: "user", content: args.prompt ?? "" }];
  const maxTokens = args.maxTokens ?? 1024;
  const provider = providerForModel(model);
  const fake = fakeReply(args.system, messages.at(-1)?.content ?? "");
  if (fake !== null) {
    return { text: fake, inputTokens: 0, outputTokens: 0, model, provider };
  }
  const apiKey = requireKey(provider);

  if (provider === "anthropic") {
    const client = new Anthropic({ apiKey, timeout: SDK_TIMEOUT_MS });
    const response = await client.messages.create({
      model,
      max_tokens: maxTokens,
      system: args.system,
      messages,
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
            timeout: SDK_TIMEOUT_MS,
            defaultHeaders: {
              "HTTP-Referer": "https://somverba.ai",
              "X-Title": "SomVerba AI",
            },
          }
        : { apiKey, timeout: SDK_TIMEOUT_MS },
    );
    const upstreamModel =
      provider === "openrouter"
        ? model.slice("openrouter/".length)
        : model;
    const response = await client.chat.completions.create({
      model: upstreamModel,
      max_completion_tokens: maxTokens,
      messages: [{ role: "system", content: args.system }, ...messages],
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
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: SDK_TIMEOUT_MS },
  });
  const response = await client.models.generateContent({
    model,
    contents: messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    config: {
      systemInstruction: args.system,
      // "LOW" is the SDK's ThinkingLevel.LOW enum value; the shared
      // helper stays SDK-free so the REST streams can use it too.
      ...(geminiGenerationConfig(model, maxTokens) as GenerateContentConfig),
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
