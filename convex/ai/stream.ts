"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { httpAction } from "../_generated/server";
import { estimateCostMicroUsd } from "./pricing";
import { getPrompt, promptIdForRewriteIntent } from "./prompts";
import {
  classifyProviderError,
  generateTextStream,
  friendlyErrorMessage,
} from "./providers";

/**
 * Server-Sent Events endpoint for streaming rewrites. The regular
 * `ai.rewrite.run` action still exists for extension callers + tests
 * that need a full JSON response; this endpoint is for the editor,
 * where surfacing tokens as they arrive matters for perceived
 * latency.
 *
 * Wire protocol (SSE):
 *   data: {"chunk":"partial text"}\n\n
 *   data: {"chunk":"more text"}\n\n
 *   ...
 *   data: {"done":true,"model":"...","inputTokens":123,"outputTokens":456}\n\n
 *
 * On error, we emit a single `data: {"error":"friendly message"}` frame
 * then close the stream. The raw upstream error still lands in
 * aiRequests so admins can see it.
 */
export const rewriteStream = httpAction(async (ctx, request) => {
  // CORS preflight — respond with the same headers the POST would set.
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(),
    });
  }

  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    return jsonError(401, "Not authenticated");
  }

  let body: {
    text?: unknown;
    intent?: unknown;
    hint?: unknown;
    documentId?: unknown;
    workspaceId?: unknown;
    includeResearch?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body");
  }
  const text = typeof body.text === "string" ? body.text : "";
  const hint = typeof body.hint === "string" ? body.hint : undefined;
  const documentId =
    typeof body.documentId === "string"
      ? (body.documentId as Id<"documents">)
      : undefined;
  const workspaceId =
    typeof body.workspaceId === "string"
      ? (body.workspaceId as Id<"workspaces">)
      : undefined;
  const includeResearch = body.includeResearch === true;
  const validIntents = [
    "improve",
    "rewrite",
    "fix",
    "shorten",
    "expand",
    "tone",
    "ask",
    "continue",
    "outline",
  ] as const;
  const intent =
    typeof body.intent === "string" &&
    (validIntents as readonly string[]).includes(body.intent)
      ? (body.intent as (typeof validIntents)[number])
      : null;
  if (intent === null) return jsonError(400, "Invalid intent");
  if (text.trim().length === 0) return jsonError(400, "Selected text is empty");

  // Reserve a quota slot BEFORE we open the upstream stream so a
  // quota-blocked request fails fast instead of streaming tokens the
  // user isn't allowed to receive.
  let gate: { model: string; tier: "small" | "large"; planKey: string };
  try {
    gate = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: text.length,
      intent,
    });
  } catch (err) {
    return jsonError(
      429,
      err instanceof Error ? err.message : "Quota check failed",
    );
  }

  const prompt = getPrompt(promptIdForRewriteIntent(intent));
  // For `continue`, the client already sends the trailing document
  // text as the prompt input, so duplicating it via the context
  // preamble is pure waste. Skip document context for that intent.
  const contextPreamble = await ctx.runQuery(
    internal.aiContext.buildPreambleForUser,
    {
      userId,
      documentId,
      workspaceId,
      includeResearch,
      documentContextChars: intent === "continue" ? 0 : undefined,
    },
  );
  const start = Date.now();

  // Build the SSE stream. We keep the stream + finalize handles so we
  // can log to aiRequests once the last chunk is done.
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const push = (payload: object) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
        );
      };

      try {
        const res = await generateTextStream({
          system: contextPreamble + prompt.system,
          prompt: prompt.user(text, hint),
          model: gate.model,
          maxTokens:
            intent === "expand" || intent === "outline" ? 2000 : 1024,
        });
        for await (const chunk of res.chunks) {
          push({ chunk });
        }
        const final = await res.finalize();
        const latencyMs = Date.now() - start;
        push({
          done: true,
          model: final.model,
          inputTokens: final.inputTokens,
          outputTokens: final.outputTokens,
          latencyMs,
        });
        // Fire-and-forget log — the client already has its answer.
        await ctx.runMutation(internal.ai.log.logRequest, {
          userId,
          feature: intent,
          model: final.model,
          tier: gate.tier,
          inputTokens: final.inputTokens,
          outputTokens: final.outputTokens,
          latencyMs,
          status: "success",
          promptId: prompt.id,
          promptVersion: prompt.version,
          costMicroUsd: estimateCostMicroUsd(
            final.model,
            final.inputTokens,
            final.outputTokens,
          ),
        });
      } catch (err) {
        const latencyMs = Date.now() - start;
        const kind = classifyProviderError(err);
        const raw = err instanceof Error ? err.message : String(err);
        // Refund the quota slot so a provider error doesn't burn it.
        await ctx
          .runMutation(internal.ai.quota.refund, {
            userId: userId as Id<"users">,
            tier: gate.tier,
          })
          .catch(() => {
            /* best-effort */
          });
        await ctx
          .runMutation(internal.ai.log.logRequest, {
            userId: userId as Id<"users">,
            feature: intent,
            model: gate.model,
            tier: gate.tier,
            inputTokens: 0,
            outputTokens: 0,
            latencyMs,
            status: "error",
            errorMessage: raw.slice(0, 500),
            promptId: prompt.id,
            promptVersion: prompt.version,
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
    headers: {
      ...corsHeaders(),
      "Content-Type": "application/json",
    },
  });
}
