"use node";

import Anthropic from "@anthropic-ai/sdk";

/**
 * Provider-neutral text-generation shim. Today it always hits Anthropic
 * Claude via the official SDK (which requires the Node runtime); a future
 * provider (OpenAI, Google, hosted OSS) can be added behind the same
 * function signature without touching feature code.
 */

const DEFAULT_MODEL = "claude-haiku-4-5-20251001";

export type GenerateResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
};

export async function generateText(args: {
  system: string;
  prompt: string;
  maxTokens?: number;
  model?: string;
}): Promise<GenerateResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set on the Convex deployment. " +
        "Run: npx convex env set ANTHROPIC_API_KEY <anthropic-key>",
    );
  }
  const client = new Anthropic({ apiKey });
  const model = args.model ?? DEFAULT_MODEL;
  const response = await client.messages.create({
    model,
    max_tokens: args.maxTokens ?? 1024,
    system: args.system,
    messages: [{ role: "user", content: args.prompt }],
  });
  const text = response.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  return {
    text,
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
    model,
  };
}
