import type { Id } from "../_generated/dataModel";
import { httpAction } from "../_generated/server";
import { MAX_HINT_CHARS, REWRITE_INTENTS } from "./intents";
import {
  AiRunError,
  CORS_HEADERS,
  jsonError,
  resolveAiUser,
  startAiRun,
  streamAiRun,
} from "./pipeline";
import { streamRewrite } from "./providerStreams";
import { getPrompt, promptIdForRewriteIntent } from "./prompts";

/**
 * SSE streaming endpoint for rewrites. Convex disallows httpAction
 * bodies in "use node" files, so this module stays in the default
 * runtime and drives provider streaming through raw `fetch` calls
 * (see providerStreams.ts). Wire protocol: see `streamAiRun`.
 */
export const rewriteStream = httpAction(async (ctx, request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  let body: {
    text?: unknown;
    intent?: unknown;
    hint?: unknown;
    documentId?: unknown;
    workspaceId?: unknown;
    includeResearch?: unknown;
    extensionToken?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body");
  }
  // Session user, or the owner of the extension floater's token.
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

  const prompt = getPrompt(promptIdForRewriteIntent(intent));
  let run;
  try {
    run = await startAiRun(ctx, {
      userId,
      feature: intent,
      intent,
      textLength: text.length,
      documentId,
      workspaceId,
      prompt,
      // Continue sends the doc tail as its input; skip doc context.
      context: {
        includeResearch: body.includeResearch === true,
        documentContextChars: intent === "continue" ? 0 : undefined,
        anchorText: text,
      },
    });
  } catch (err) {
    if (err instanceof AiRunError) return jsonError(err.status, err.message);
    throw err;
  }

  return streamAiRun(run, (model) =>
    streamRewrite({
      system: run.preamble + prompt.system,
      prompt: prompt.user(text, hint),
      model,
      maxTokens: intent === "expand" || intent === "outline" ? 2000 : 1024,
    }),
  );
});
