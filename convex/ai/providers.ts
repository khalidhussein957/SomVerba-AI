"use node";

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";

/**
 * Provider-neutral text-generation shim.
 *
 * Supports three providers today (Anthropic, OpenAI, Google Gemini),
 * selected by inspecting the model name. Callers just pass a model
 * string; we route to the right SDK. Set the corresponding env var on
 * the Convex deployment:
 *
 *   npx convex env set ANTHROPIC_API_KEY  sk-ant-...
 *   npx convex env set OPENAI_API_KEY     sk-...
 *   npx convex env set GEMINI_API_KEY     AIza...
 *
 * Optional deployment-wide default:
 *   npx convex env set AI_DEFAULT_MODEL   claude-haiku-4-5-20251001
 */

type Provider = "anthropic" | "openai" | "gemini";

const HARDCODED_DEFAULT_MODEL = "claude-haiku-4-5-20251001";

export type GenerateResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
  provider: Provider;
};

/** Pick a provider from a model name. Prefix-based, purely local. */
function providerForModel(model: string): Provider {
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
    `Unknown model prefix: "${model}". Use a claude-*, gpt-*/o*, or gemini-* model.`,
  );
}

function requireKey(provider: Provider): string {
  const map: Record<Provider, string> = {
    anthropic: "ANTHROPIC_API_KEY",
    openai: "OPENAI_API_KEY",
    gemini: "GEMINI_API_KEY",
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

  if (provider === "openai") {
    const client = new OpenAI({ apiKey });
    const response = await client.chat.completions.create({
      model,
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
