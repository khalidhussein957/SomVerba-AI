import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { httpAction } from "../_generated/server";
import {
  AiRunError,
  CORS_HEADERS,
  jsonError,
  resolveAiUser,
  startAiRun,
  streamAiRun,
} from "./pipeline";
import { CHAT_SYSTEM } from "./prompts";
import { type ChatMessage, streamChat } from "./providerStreams";
import { TOOLS_PROMPT } from "./tools";

/**
 * SSE streaming endpoint for chat replies. Convex disallows
 * httpAction bodies in "use node" files, so this module drives
 * provider streaming via plain `fetch` (see providerStreams.ts).
 *
 * User turn is persisted BEFORE we open the upstream stream so it
 * survives a mid-stream client disconnect. Assistant turn is
 * appended once the stream finalizes.
 */
export const chatStream = httpAction(async (ctx, request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  let body: {
    conversationId?: unknown;
    userMessage?: unknown;
    extensionToken?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body");
  }
  // Session user, or the owner of the extension popup's token.
  let userId;
  try {
    userId = await resolveAiUser(
      ctx,
      typeof body.extensionToken === "string" ? body.extensionToken : undefined,
    );
  } catch (err) {
    if (err instanceof AiRunError) return jsonError(err.status, err.message);
    throw err;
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

  let run;
  try {
    run = await startAiRun(ctx, {
      userId,
      feature: "chat",
      intent: "chat",
      textLength: trimmed.length,
      context: {},
    });
  } catch (err) {
    if (err instanceof AiRunError) return jsonError(err.status, err.message);
    throw err;
  }

  // Persist the user turn, then load the last 20 turns (including it)
  // from the DB. A failure here refunds the slot.
  let history: ChatMessage[];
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
    await run.fail(err);
    return jsonError(400, err instanceof Error ? err.message : "Failed");
  }

  return streamAiRun(
    run,
    (model, toolTurns) =>
      streamChat({
        model,
        system: `${run.preamble}${CHAT_SYSTEM}\n\n${TOOLS_PROMPT}`,
        history: [...history, ...toolTurns],
        maxTokens: 1024,
      }),
    async (text, usage) => {
      await ctx.runMutation(internal.chat.appendAssistantMessage, {
        requestId: run.requestId,
        conversationId,
        userId,
        content: text,
        model: usage.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      });
    },
    (call) => ctx.runQuery(internal.ai.tools.run, { userId, ...call }),
  );
});
