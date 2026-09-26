import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { httpAction } from "../_generated/server";
import { estimateCostMicroUsd } from "./pricing";
import {
  classifyProviderError,
  friendlyErrorMessage,
} from "./providerErrors";
import { streamChat } from "./providerStreams";

/**
 * SSE streaming endpoint for chat replies. Convex disallows
 * httpAction bodies in "use node" files, so this module drives
 * provider streaming via plain `fetch` (see providerStreams.ts)
 * instead of the Node SDKs used by the non-streaming actions.
 *
 * User turn is persisted BEFORE we open the upstream stream so it
 * survives a mid-stream client disconnect. Assistant turn is
 * appended once the stream finalizes.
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

  // Read before reserving quota so a failure here can't burn a slot.
  const contextPreamble: string = await ctx.runQuery(
    internal.aiContext.buildPreambleForUser,
    { userId },
  );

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

  // Persist the user turn, then load the last 20 turns (including it).
  // Refund the reserved slot if either fails.
  let history: Array<{ role: "user" | "assistant"; content: string }>;
  try {
    await ctx.runMutation(internal.chat.appendUserMessage, {
      conversationId,
      userId,
      content: trimmed,
    });
    history = await ctx.runQuery(internal.chat.listMessagesForAction, {
      conversationId,
      userId,
    });
  } catch (err) {
    await ctx
      .runMutation(internal.ai.quota.refund, { userId, tier: gate.tier })
      .catch(() => {});
    return jsonError(400, err instanceof Error ? err.message : "Failed");
  }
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
      // Set once the provider has delivered the full reply. Failures
      // after that (client gone, DB write) must not refund quota.
      let completed = false;
      try {
        const handle = streamChat({
          model: gate.model,
          system: contextPreamble + CHAT_SYSTEM,
          history,
          maxTokens: 1024,
        });
        for await (const chunk of handle.chunks) {
          accumulated += chunk;
          push({ chunk });
        }
        const final = await handle.finalize();
        completed = true;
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
            feature: "chat",
            model: gate.model,
            tier: gate.tier,
            inputTokens: 0,
            outputTokens: 0,
            latencyMs,
            status: "error",
            errorMessage: raw.slice(0, 500),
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
