import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { httpAction } from "../_generated/server";
import { estimateCostMicroUsd } from "./pricing";
import {
  classifyProviderError,
  friendlyErrorMessage,
} from "./providerErrors";
import { MAX_HINT_CHARS, REWRITE_INTENTS } from "./intents";
import { streamRewrite } from "./providerStreams";
import { getPrompt, promptIdForRewriteIntent } from "./prompts";

/**
 * SSE streaming endpoint for rewrites. Convex disallows httpAction
 * bodies in "use node" files, so this module stays in the default
 * runtime and drives provider streaming through raw `fetch` calls
 * (see providerStreams.ts) instead of the Node SDKs used by the
 * non-streaming actions in providers.ts.
 *
 * Wire protocol (SSE):
 *   data: {"chunk":"partial text"}\n\n
 *   ...
 *   data: {"done":true,"model":"...","inputTokens":N,"outputTokens":M}\n\n
 * or one `data: {"error":"..."}` frame on failure.
 */
export const rewriteStream = httpAction(async (ctx, request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  const userId = await getAuthUserId(ctx);
  if (userId === null) return jsonError(401, "Not authenticated");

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
  const intent =
    typeof body.intent === "string" &&
    (REWRITE_INTENTS as readonly string[]).includes(body.intent)
      ? (body.intent as (typeof REWRITE_INTENTS)[number])
      : null;
  if (intent === null) return jsonError(400, "Invalid intent");
  if (text.trim().length === 0)
    return jsonError(400, "Selected text is empty");
  if (hint !== undefined && hint.length > MAX_HINT_CHARS)
    return jsonError(400, `Hint too long (${MAX_HINT_CHARS} char cap)`);

  // Build (and authorize) the context preamble BEFORE reserving quota
  // so an access failure doesn't burn a slot. For `continue`, the
  // client sends trailing doc text as the prompt, so duplicating it via
  // the context preamble wastes tokens.
  let contextPreamble: string;
  try {
    contextPreamble = await ctx.runQuery(
      internal.aiContext.buildPreambleForUser,
      {
        userId,
        documentId,
        workspaceId,
        includeResearch,
        documentContextChars: intent === "continue" ? 0 : undefined,
      },
    );
  } catch {
    return jsonError(404, "Not found");
  }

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

  const start = Date.now();
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const push = (payload: object) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
        );
      };
      // Set once the provider has delivered the full reply. Failures
      // after that (client gone, log write) must not refund quota.
      let completed = false;
      try {
        const handle = streamRewrite({
          system: contextPreamble + prompt.system,
          prompt: prompt.user(text, hint),
          model: gate.model,
          maxTokens:
            intent === "expand" || intent === "outline" ? 2000 : 1024,
        });
        for await (const chunk of handle.chunks) push({ chunk });
        const final = await handle.finalize();
        completed = true;
        const latencyMs = Date.now() - start;
        await ctx.runMutation(internal.ai.log.logRequest, {
          userId,
          workspaceId, documentId,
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
        push({
          done: true,
          model: final.model,
          inputTokens: final.inputTokens,
          outputTokens: final.outputTokens,
          latencyMs,
        });
      } catch (err) {
        if (completed) return;
        const latencyMs = Date.now() - start;
        const kind = classifyProviderError(err);
        const raw = err instanceof Error ? err.message : String(err);
        await ctx
          .runMutation(internal.ai.quota.refund, {
            userId,
            tier: gate.tier,
          })
          .catch(() => {});
        await ctx
          .runMutation(internal.ai.log.logRequest, {
            userId,
            workspaceId, documentId,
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
          .catch(() => {});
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
    headers: { ...corsHeaders(), "Content-Type": "application/json" },
  });
}
