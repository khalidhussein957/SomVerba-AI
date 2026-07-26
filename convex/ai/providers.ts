"use node";

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";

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
 */

type Provider = "anthropic" | "openai" | "gemini" | "openrouter";

const HARDCODED_DEFAULT_MODEL = "openrouter/google/gemini-2.5-flash-lite";

export type GenerateResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
  provider: Provider;
};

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
  ) {
    return "openai";
  }
  throw new Error(
    `Unknown model prefix: "${model}". Use claude-*, gpt-*/o*, gemini-*, or openrouter/<vendor>/<model>.`,
  );
}

function requireKey(provider: Provider): string {
  const map: Record<Provider, string> = {
    anthropic: "ANTHROPIC_API_KEY",
    openai: "OPENAI_API_KEY",
    gemini: "GEMINI_API_KEY",
    openrouter: "OPENROUTER_API_KEY",
  };
  const envName = map[provider];
  const value = process.env[envName];
  if (!value) {
    throw new Error(
      `${envName} is not set on the Convex deployment. ` +
        `Run: npx convex env set ${envName} <key>`,
    );
  }
  return value;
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
      maxOutputTokens: maxTokens,
    },
  });
  const text = (response.text ?? "").trim();
  return {
    text,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    model,
    provider,
  };
}
