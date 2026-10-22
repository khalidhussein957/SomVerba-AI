/**
 * Default-runtime streaming helpers for the four AI providers.
 *
 * The regular provider actions in `providers.ts` use the official
 * SDKs, which import Node built-ins at module load — fine for
 * internalAction files marked `"use node"`, but Convex disallows
 * httpAction bodies in Node-runtime files. So the streaming
 * endpoints (`/ai/rewrite/stream`, `/ai/chat/stream`) can't use
 * those SDKs.
 *
 * This module implements the same streaming logic via plain `fetch`
 * against each provider's public REST API.
 *
 * Also the single home of the provider routing helpers
 * (`providerForModel`, `requireKey`, Gemini generation config) — the
 * "use node" provider files import them from here, since default-
 * runtime files can't import from Node files.
 */

import { classifyProviderError } from "./providerErrors";

export type Provider = "anthropic" | "openai" | "gemini" | "openrouter";
export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type StreamHandle = {
  chunks: AsyncIterable<string>;
  finalize: () => Promise<{
    text: string;
    inputTokens: number;
    outputTokens: number;
    model: string;
  }>;
};

export const HARDCODED_DEFAULT_MODEL = "openrouter/google/gemini-2.5-flash-lite";

export function providerForModel(model: string): Provider {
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
  throw new Error(
    `Unknown model prefix: "${model}". Use claude-*, gpt-*/o*, gemini-*, or openrouter/<vendor>/<model>.`,
  );
}

/** providerForModel, but null for an unroutable model name. */
export function safeProviderForModel(model: string): Provider | null {
  try {
    return providerForModel(model);
  } catch {
    return null;
  }
}

export const PROVIDER_KEY_ENV: Record<Provider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

/**
 * Models to try, in order, after `primary` failed with `firstError`.
 * Only providers with an API key configured; skips the primary's
 * provider on credit/auth failures (the same account won't suddenly
 * succeed on another model). Ordered cheap→premium so we don't burn
 * budget. Zero-cost `:free` models are only a fallback for the free
 * plan — paying users never silently drop to them. Used by both the
 * SDK path (providers.ts) and the SSE streams (pipeline.ts).
 */
export function fallbackModels(
  primary: string,
  firstError: unknown,
  planKey: string,
): string[] {
  const kind = classifyProviderError(firstError);
  const skipProvider =
    kind === "credit" || kind === "auth" ? safeProviderForModel(primary) : null;
  const candidates = [
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
    "openrouter/google/gemini-2.5-flash-lite",
    // Free-plan only (see the :free rule below). Check the list at
    // openrouter.ai/api/v1/models when one disappears.
    "openrouter/google/gemma-4-26b-a4b-it:free",
    "openrouter/google/gemma-4-31b-it:free",
    "openrouter/qwen/qwen3.8-27b:free",
    "gpt-4o-mini",
    "claude-haiku-4-5-20251001",
  ];
  return candidates.filter((c) => {
    if (c === primary) return false;
    if (c.endsWith(":free") && planKey !== "free") return false;
    const p = safeProviderForModel(c);
    return p !== null && p !== skipProvider && !!process.env[PROVIDER_KEY_ENV[p]];
  });
}

/**
 * AI_FAKE (set only on the local end-to-end test backend): canned
 * replies instead of provider calls, so tests are free and
 * deterministic yet still run the whole pipeline. The reply shape
 * follows the prompt's expected JSON.
 */
export function fakeReply(system: string, input: string): string | null {
  if (!process.env.AI_FAKE) return null;
  if (system.includes("Help a student develop a research proposal")) {
    return JSON.stringify({
      objectives: ["Describe attendance patterns", "Explore links with learning"],
      questions: ["What attendance patterns are reported?", "How is attendance associated with learning?"],
      methodology: "The study would analyze eligible evidence using a documented selection and synthesis process.",
      assumptions: ["Confirm access to suitable evidence with the supervisor."],
      nextSteps: ["Agree on eligibility criteria before collecting evidence."],
    });
  }
  if (system.includes('"passages"')) {
    // writing.aiPatterns.v1: the first sentence of the input.
    const first = input.match(/[^.!?]+[.!?]/)?.[0]?.trim();
    return JSON.stringify({
      passages: first ? [{ text: first, reason: "Generic phrasing." }] : [],
    });
  }
  if (system.includes('"results"')) {
    // claim.evidence.v1: every numbered source supports the claim.
    const n = input.match(/^Source \d+:/gm)?.length ?? 0;
    return JSON.stringify({
      results: Array.from({ length: n }, (_, i) => ({
        source: i + 1,
        role: "supporting",
        confidence: 0.9,
        quote: "Fake supporting quote.",
        notes: "Fake verdict.",
      })),
    });
  }
  if (system.includes('"claims"')) {
    // claim.detect.v1: the first sentence of the input.
    const first = input.match(/[^.!?]+[.!?]/)?.[0]?.trim();
    return JSON.stringify({ claims: first ? [first] : [] });
  }
  if (system.includes('"issues"')) return JSON.stringify({ issues: [] });
  return `Improved: ${input.trim()}`;
}

export function requireKey(provider: Provider): string {
  const envName = PROVIDER_KEY_ENV[provider];
  const value = process.env[envName];
  if (!value) {
    throw new Error(
      `${envName} is not set on the Convex deployment. ` +
        `Run: npx convex env set ${envName} <key>`,
    );
  }
  return value;
}

/**
 * Gemini counts thinking tokens against `maxOutputTokens`, so a 1024
 * cap can be eaten by thoughts before any visible text.
 *  - 3.x: thinking can't be turned off, only lowered; use LOW and add
 *    headroom on top of the visible-output cap.
 *  - 2.5 (legacy, old accounts only): Flash / Flash-Lite turn thinking
 *    off; Pro can't, so it gets a fixed budget on top.
 * Same shape works for the SDK `config` and the REST `generationConfig`.
 */
const GEMINI_3_THINKING_HEADROOM = 1024;

export function geminiGenerationConfig(
  model: string,
  maxTokens: number,
): {
  maxOutputTokens: number;
  thinkingConfig?: { thinkingBudget: number } | { thinkingLevel: "LOW" };
} {
  if (model.startsWith("gemini-3")) {
    return {
      maxOutputTokens: maxTokens + GEMINI_3_THINKING_HEADROOM,
      thinkingConfig: { thinkingLevel: "LOW" },
    };
  }
  if (!model.startsWith("gemini-2.5")) return { maxOutputTokens: maxTokens };
  const thinkingBudget = model.includes("-pro") ? 1024 : 0;
  return {
    maxOutputTokens: maxTokens + thinkingBudget,
    thinkingConfig: { thinkingBudget },
  };
}

/** Billable Gemini output = visible candidates + thinking tokens. */
export function geminiOutputTokens(usage?: {
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
}): number | undefined {
  if (usage?.candidatesTokenCount === undefined) return undefined;
  return usage.candidatesTokenCount + (usage.thoughtsTokenCount ?? 0);
}

/**
 * Streaming rewrite: single system message + single user prompt.
 * Wraps the multi-turn helper below with a synthetic one-user-turn
 * history so both httpActions share one code path.
 */
export function streamRewrite(args: {
  system: string;
  prompt: string;
  maxTokens: number;
  model?: string;
}): StreamHandle {
  const model =
    args.model ?? process.env.AI_DEFAULT_MODEL ?? HARDCODED_DEFAULT_MODEL;
  return streamChat({
    model,
    system: args.system,
    history: [{ role: "user", content: args.prompt }],
    maxTokens: args.maxTokens,
  });
}

/**
 * Streaming chat: full multi-turn history, sends the whole thing on
 * every call. Yields text deltas as they arrive; `finalize` waits
 * for the stream to close and returns aggregate token counts.
 */
export function streamChat(args: {
  model: string;
  system: string;
  history: ChatMessage[];
  maxTokens: number;
}): StreamHandle {
  const provider = providerForModel(args.model);
  const fake = fakeReply(args.system, args.history.at(-1)?.content ?? "");
  if (fake !== null) {
    return {
      chunks: (async function* () {
        yield fake;
      })(),
      finalize: async () => ({ text: fake, inputTokens: 0, outputTokens: 0, model: args.model }),
    };
  }
  const apiKey = requireKey(provider);
  let text = "";
  let inputTokens = 0;
  let outputTokens = 0;

  async function* iterate() {
    if (provider === "anthropic") {
      yield* streamAnthropic(args, apiKey, (chunk, usage) => {
        text += chunk;
        if (usage) {
          inputTokens = usage.input ?? inputTokens;
          outputTokens = usage.output ?? outputTokens;
        }
      });
    } else if (provider === "openai" || provider === "openrouter") {
      yield* streamOpenAI(args, provider, apiKey, (chunk, usage) => {
        text += chunk;
        if (usage) {
          inputTokens = usage.input ?? inputTokens;
          outputTokens = usage.output ?? outputTokens;
        }
      });
    } else {
      yield* streamGemini(args, apiKey, (chunk, usage) => {
        text += chunk;
        if (usage) {
          inputTokens = usage.input ?? inputTokens;
          outputTokens = usage.output ?? outputTokens;
        }
      });
    }
  }

  return {
    chunks: iterate(),
    finalize: async () => ({
      text,
      inputTokens,
      outputTokens,
      model: args.model,
    }),
  };
}

// ─── Anthropic ──────────────────────────────────────────────────────

async function* streamAnthropic(
  args: { model: string; system: string; history: ChatMessage[]; maxTokens: number },
  apiKey: string,
  onChunk: (
    chunk: string,
    usage?: { input?: number; output?: number },
  ) => void,
): AsyncGenerator<string> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: args.model,
      max_tokens: args.maxTokens,
      system: args.system,
      messages: args.history.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      stream: true,
    }),
  });
  if (!response.ok || response.body === null) {
    const errBody = await response.text().catch(() => "");
    throw makeStatusError(response.status, `Anthropic: ${errBody}`);
  }
  for await (const event of parseSse(response.body)) {
    if (event.event === "error") {
      // Mid-stream failure (e.g. overloaded_error) arrives as an SSE
      // event on a 200 response. Surface it so the caller logs a
      // failure and refunds instead of finishing with partial text.
      let type = "error";
      let message = event.data;
      try {
        const data = JSON.parse(event.data) as {
          error?: { type?: string; message?: string };
        };
        type = data.error?.type ?? type;
        message = data.error?.message ?? message;
      } catch {
        /* keep raw data */
      }
      throw makeStatusError(
        type === "overloaded_error" ? 529 : type === "rate_limit_error" ? 429 : 500,
        `Anthropic stream ${type}: ${message}`,
      );
    }
    if (event.event === "content_block_delta") {
      try {
        const data = JSON.parse(event.data) as {
          delta?: { type?: string; text?: string };
        };
        if (data.delta?.type === "text_delta" && data.delta.text) {
          onChunk(data.delta.text);
          yield data.delta.text;
        }
      } catch {
        /* skip malformed frame */
      }
    } else if (event.event === "message_start" || event.event === "message_delta") {
      try {
        const data = JSON.parse(event.data) as {
          message?: { usage?: { input_tokens?: number; output_tokens?: number } };
          usage?: { input_tokens?: number; output_tokens?: number };
        };
        const usage = data.message?.usage ?? data.usage;
        if (usage) {
          onChunk("", {
            input: usage.input_tokens,
            output: usage.output_tokens,
          });
        }
      } catch {
        /* skip */
      }
    }
  }
}

// ─── OpenAI + OpenRouter ────────────────────────────────────────────

async function* streamOpenAI(
  args: { model: string; system: string; history: ChatMessage[]; maxTokens: number },
  provider: "openai" | "openrouter",
  apiKey: string,
  onChunk: (
    chunk: string,
    usage?: { input?: number; output?: number },
  ) => void,
): AsyncGenerator<string> {
  const url =
    provider === "openrouter"
      ? "https://openrouter.ai/api/v1/chat/completions"
      : "https://api.openai.com/v1/chat/completions";
  const upstreamModel =
    provider === "openrouter"
      ? args.model.slice("openrouter/".length)
      : args.model;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${apiKey}`,
  };
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = "https://somverba.ai";
    headers["X-Title"] = "SomVerba AI";
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: upstreamModel,
      max_completion_tokens: args.maxTokens,
      messages: [
        { role: "system", content: args.system },
        ...args.history.map((m) => ({ role: m.role, content: m.content })),
      ],
      stream: true,
      stream_options: { include_usage: true },
    }),
  });
  if (!response.ok || response.body === null) {
    const errBody = await response.text().catch(() => "");
    throw makeStatusError(
      response.status,
      `${provider === "openrouter" ? "OpenRouter" : "OpenAI"}: ${errBody}`,
    );
  }
  for await (const event of parseSse(response.body)) {
    if (event.data === "[DONE]") continue;
    try {
      const chunk = JSON.parse(event.data) as {
        choices?: { delta?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (chunk.usage) {
        onChunk("", {
          input: chunk.usage.prompt_tokens,
          output: chunk.usage.completion_tokens,
        });
      }
      const delta = chunk.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta.length > 0) {
        onChunk(delta);
        yield delta;
      }
    } catch {
      /* skip malformed */
    }
  }
}

// ─── Gemini ─────────────────────────────────────────────────────────

async function* streamGemini(
  args: { model: string; system: string; history: ChatMessage[]; maxTokens: number },
  apiKey: string,
  onChunk: (
    chunk: string,
    usage?: { input?: number; output?: number },
  ) => void,
): AsyncGenerator<string> {
  // Key goes in a header, not the query string, so it can't leak via
  // URL logging.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(args.model)}:streamGenerateContent?alt=sse`;
  // Gemini expects "user" / "model" role names.
  const contents = args.history.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents,
      systemInstruction: { role: "user", parts: [{ text: args.system }] },
      generationConfig: geminiGenerationConfig(args.model, args.maxTokens),
    }),
  });
  if (!response.ok || response.body === null) {
    const errBody = await response.text().catch(() => "");
    throw makeStatusError(response.status, `Gemini: ${errBody}`);
  }
  for await (const event of parseSse(response.body)) {
    try {
      const chunk = JSON.parse(event.data) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
        };
      };
      if (chunk.usageMetadata) {
        onChunk("", {
          input: chunk.usageMetadata.promptTokenCount,
          output: geminiOutputTokens(chunk.usageMetadata),
        });
      }
      const parts = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) {
        if (typeof p.text === "string" && p.text.length > 0) {
          onChunk(p.text);
          yield p.text;
        }
      }
    } catch {
      /* skip malformed */
    }
  }
}

// ─── SSE parser ─────────────────────────────────────────────────────

/**
 * Parse an SSE-flavoured ReadableStream into an async iterator of
 * `{event, data}` records. Supports the standard SSE grammar:
 *   event: <name>\n
 *   data: <payload>\n
 *   \n
 * Handles multi-line data blocks (concatenates lines with '\n') and
 * buffers cross-chunk fragments.
 */
export async function* parseSse(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "message";
  const dataLines: string[] = [];

  const flush = (): { event: string; data: string } | null => {
    if (dataLines.length === 0) return null;
    const result = { event, data: dataLines.join("\n") };
    event = "message";
    dataLines.length = 0;
    return result;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Split on both LF-LF (standard) and CRLF-CRLF.
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "") {
          const flushed = flush();
          if (flushed) yield flushed;
          continue;
        }
        if (line.startsWith(":")) continue; // SSE comment
        const idx = line.indexOf(":");
        const field = idx === -1 ? line : line.slice(0, idx);
        const raw = idx === -1 ? "" : line.slice(idx + 1);
        const value = raw.startsWith(" ") ? raw.slice(1) : raw;
        if (field === "event") event = value;
        else if (field === "data") dataLines.push(value);
        // Ignore id / retry / other fields for our use.
      }
    }
  } finally {
    // Closes the provider connection when the consumer stops early
    // (iterator return()); a no-op once the body was fully read.
    await reader.cancel().catch(() => {});
  }
  const flushed = flush();
  if (flushed) yield flushed;
}

/**
 * Attach a `status` to the thrown Error so upstream classifiers
 * (classifyProviderError) can identify 402/429/5xx without parsing
 * the message string.
 */
function makeStatusError(status: number, message: string): Error {
  const err = new Error(message) as Error & { status?: number };
  err.status = status;
  return err;
}
