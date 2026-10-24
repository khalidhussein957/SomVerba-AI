import { getAuthUserId } from "@convex-dev/auth/server";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { ContextOptions } from "./context";
import type { AiFeature, Intent } from "./intents";
import { estimateCostMicroUsd, estimateTokens } from "./pricing";
import {
  classifyProviderError,
  friendlyErrorMessage,
  type ProviderFailureKind,
} from "./providerErrors";
import {
  type ChatMessage,
  fallbackModels,
  type StreamHandle,
} from "./providerStreams";
import { parseToolCall, type ToolCall } from "./tools";

/**
 * The one AI request pipeline. Every entry point (rewrite, grammar,
 * chat, project actions, and both SSE streams) runs the same steps:
 *
 *   1. authorize + build context  (buildContextPreamble checks access)
 *   2. reserve quota              (checkAndConsume picks model + tier)
 *   3. caller calls the provider  (SDK, fallback chain, or stream)
 *   4. run.succeed(...)           log attempts + success row with cost
 *      or run.fail(err)           refund (unless output was already
 *                                 delivered), log, return a friendly Error
 *
 * Context is built BEFORE quota so an access failure never burns a
 * slot. Once succeed() is called the reply was delivered, so nothing
 * after it refunds. Default runtime, so both Node actions and
 * httpActions can use it.
 *
 * Every error meant for the user is a ConvexError: Convex redacts the
 * message of any other error to "Server Error" in production.
 */

export type Usage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
};

export type FallbackAttempt = {
  model: string;
  kind: ProviderFailureKind;
  message: string;
};

/** Thrown by startAiRun before quota is touched (401/404) or by the
 *  quota gate (429). httpActions map `status` to the response code;
 *  actions let it propagate, and the client reads `data`. */
export class AiRunError extends ConvexError<string> {
  constructor(
    public status: 401 | 404 | 429,
    message: string,
  ) {
    super(message);
  }
}

/** User-facing text for a quota-gate failure. Quota errors are
 *  ConvexErrors with a string; the rate limiter's carries an object. */
function quotaMessage(err: unknown): string {
  if (err instanceof ConvexError) {
    if (typeof err.data === "string") return err.data;
    if ((err.data as { kind?: unknown })?.kind === "RateLimited") {
      return "Too many AI requests. Wait a minute and try again.";
    }
  }
  return "Quota check failed";
}

export type AiRunRequest = {
  userId: Id<"users">;
  /** Logged as aiRequests.feature; picks the plan's featureModels entry. */
  feature: AiFeature;
  /** Plan gate: which intent the quota check charges. */
  intent: Intent;
  textLength: number;
  workspaceId?: Id<"workspaces">;
  documentId?: Id<"documents">;
  prompt?: { id: string; version: number };
  /** false skips the preamble (extension callers have no anchors). */
  context?:
    | false
    | Omit<ContextOptions, "documentId" | "workspaceId">;
};

export type AiRun = {
  /** Groups this request's log rows; clients send it back with feedback. */
  requestId: string;
  model: string;
  tier: "small" | "large";
  planKey: string;
  /** Context preamble to prepend to the prompt's system message. */
  preamble: string;
  /** Input text + preamble length, for estimating unreported tokens. */
  promptChars: number;
  /** Log a delivered reply. Returns latency in ms. */
  succeed: (usage: Usage, attempts?: FallbackAttempt[]) => Promise<number>;
  /** Refund + log a failed request. Returns the user-facing error to
   *  throw (raw provider text never reaches the user). Pass `usage`
   *  when the provider answered but post-processing failed. `delivered`
   *  (partial output already reached the user) keeps the charge: no
   *  refund, and the row is logged `charged` with its cost. */
  fail: (
    err: unknown,
    usage?: Usage,
    delivered?: boolean,
  ) => Promise<ConvexError<string>>;
};

/** Session user, or the owner of a valid extension token. */
export async function resolveAiUser(
  ctx: ActionCtx,
  extensionToken: string | undefined,
): Promise<Id<"users">> {
  const userId = extensionToken
    ? await ctx.runQuery(internal.extension.getUserIdByToken, {
        token: extensionToken,
        now: Date.now(),
      })
    : await getAuthUserId(ctx);
  if (userId === null) throw new AiRunError(401, "Not authenticated");
  return userId;
}

export async function startAiRun(
  ctx: ActionCtx,
  req: AiRunRequest,
): Promise<AiRun> {
  let preamble = "";
  if (req.context !== false) {
    try {
      preamble = await ctx.runQuery(internal.aiContext.buildPreambleForUser, {
        ...req.context,
        userId: req.userId,
        documentId: req.documentId,
        workspaceId: req.workspaceId,
      });
    } catch {
      throw new AiRunError(404, "Not found");
    }
  }

  const requestId = crypto.randomUUID();
  let gate: FunctionReturnType<typeof internal.ai.quota.checkAndConsume>;
  try {
    gate = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId: req.userId,
      textLength: req.textLength,
      intent: req.intent,
      feature: req.feature,
      requestId,
      workspaceId: req.workspaceId,
      documentId: req.documentId,
    });
  } catch (err) {
    throw new AiRunError(429, quotaMessage(err));
  }

  const start = Date.now();
  const base = {
    requestId,
    userId: req.userId,
    workspaceId: req.workspaceId,
    documentId: req.documentId,
    feature: req.feature,
    tier: gate.tier,
    promptId: req.prompt?.id,
    promptVersion: req.prompt?.version,
  };
  const logAttempts = async (attempts: FallbackAttempt[]) => {
    for (const a of attempts) {
      await ctx.runMutation(internal.ai.log.logRequest, {
        ...base,
        model: a.model,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 0,
        status: "error",
        errorCode: a.kind,
        errorMessage: `${a.kind}: ${a.message}`.slice(0, 500),
      });
    }
  };

  return {
    ...gate,
    requestId: base.requestId,
    preamble,
    promptChars: req.textLength + preamble.length,
    succeed: async (usage, attempts = []) => {
      const latencyMs = Date.now() - start;
      await logAttempts(attempts);
      await ctx.runMutation(internal.ai.log.logRequest, {
        ...base,
        // Picked, not spread: callers pass whole provider results and
        // logRequest's validator rejects unknown fields.
        model: usage.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        latencyMs,
        status: "success",
        costMicroUsd: estimateCostMicroUsd(
          usage.model,
          usage.inputTokens,
          usage.outputTokens,
        ),
      });
      return latencyMs;
    },
    fail: async (err, usage, delivered = false) => {
      const latencyMs = Date.now() - start;
      // Best effort: a failing refund/log must not mask the real error.
      if (!delivered) {
        await ctx.runMutation(internal.ai.quota.refund, {
          userId: req.userId,
          tier: gate.tier,
          paidWith: gate.paidWith,
          creditCost: gate.creditCost,
          requestId,
        }).catch(() => {});
      }
      const attempts = (err as { attempts?: FallbackAttempt[] }).attempts;
      if (attempts?.length) {
        await logAttempts(attempts).catch(() => {});
      } else {
        const model = usage?.model ?? gate.model;
        const inputTokens = usage?.inputTokens ?? 0;
        const outputTokens = usage?.outputTokens ?? 0;
        await ctx
          .runMutation(internal.ai.log.logRequest, {
            ...base,
            model,
            inputTokens,
            outputTokens,
            latencyMs,
            status: "error",
            errorCode:
              (err as { errorCode?: string } | null)?.errorCode ??
              classifyProviderError(err),
            errorMessage: (err instanceof Error
              ? err.message
              : String(err)
            ).slice(0, 500),
            ...(delivered && {
              charged: true,
              costMicroUsd: estimateCostMicroUsd(model, inputTokens, outputTokens),
            }),
          })
          .catch(() => {});
      }
      return new ConvexError(friendlyErrorMessage(classifyProviderError(err)));
    },
  };
}

// ─── SSE transport for the streaming httpActions ─────────────────────
//
// Wire protocol:
//   data: {"chunk":"partial text"}   (repeated)
//   data: {"done":true,"model":...,"inputTokens":N,"outputTokens":M,"latencyMs":L}
// or a single data: {"error":"..."} frame on failure.

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

export function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// A provider that hasn't produced its first chunk by now is treated as
// down and the next fallback is tried.
const FIRST_CHUNK_TIMEOUT_MS = 30_000;
const MAX_TOOL_ROUNDS = 3;

async function firstChunk(chunks: AsyncIterator<string>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void chunks.return?.();
      const err = new Error(
        `Provider timed out: no output after ${FIRST_CHUNK_TIMEOUT_MS / 1000}s`,
      );
      err.name = "TimeoutError";
      reject(err);
    }, FIRST_CHUNK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([chunks.next(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Open a stream on `run.model`, falling back through `fallbackModels`
 * while a provider fails before its first chunk. Once text has reached
 * the client a switch would splice two replies, so later failures just
 * throw. Errors carry the failed attempts for run.fail() to log.
 */
async function openWithFallback(
  run: AiRun,
  open: (model: string) => StreamHandle,
  attempts: FallbackAttempt[],
) {
  let models = [run.model];
  let firstError: unknown;
  for (let i = 0; i < models.length; i++) {
    try {
      const handle = open(models[i]);
      const chunks = handle.chunks[Symbol.asyncIterator]();
      const first = await firstChunk(chunks);
      return { handle, chunks, first, model: models[i] };
    } catch (err) {
      attempts.push({
        model: models[i],
        kind: classifyProviderError(err),
        message: err instanceof Error ? err.message : String(err),
      });
      if (i === 0) {
        firstError = err;
        models = [run.model, ...fallbackModels(run.model, err, run.planKey)];
      }
    }
  }
  // Every model failed: surface the first error (its status picks the
  // friendly message) with the whole chain attached.
  throw Object.assign(
    firstError instanceof Error ? firstError : new Error(String(firstError)),
    { attempts },
  );
}

/**
 * Pipe a provider stream to the client as SSE and settle the run:
 * succeed() once the provider delivered the whole reply, fail() if it
 * didn't: refunded only if no text reached the client yet. Errors after
 * succeed() (client gone, `onComplete` write) never refund. `onComplete`
 * runs after logging, before the done frame; after a charged failure it
 * gets the partial text the user already saw (and paid for).
 *
 * With `runTool`, a reply that starts with `{` or ``` is held back: if
 * it's a tool call (see ai/tools.ts) the tool runs, the exchange is
 * handed to `open` as extra turns, and the model answers again (up to
 * MAX_TOOL_ROUNDS). Any other reply streams live as usual.
 */
export function streamAiRun(
  run: AiRun,
  open: (model: string, toolTurns: ChatMessage[]) => StreamHandle,
  onComplete?: (text: string, usage: Usage) => Promise<void>,
  runTool?: (call: ToolCall) => Promise<string>,
): Response {
  const encoder = new TextEncoder();
  let disconnected = false;
  const stream = new ReadableStream({
    cancel() {
      // The client went away. Checked per chunk rather than ending the
      // provider stream here, so a stream that ends naturally is always
      // a full reply (a cancel after the last chunk still succeeds).
      disconnected = true;
    },
    async start(controller) {
      const push = (payload: object) =>
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
        );
      // Once text reached the client the run is charged even if it then
      // fails (reserve -> consume); before that, a failure refunds.
      let delivered = false;
      const pushChunk = (chunk: string) => {
        push({ chunk, requestId: run.requestId });
        delivered = true;
      };
      let completed = false;
      const attempts: FallbackAttempt[] = [];
      const usage = { model: run.model, inputTokens: 0, outputTokens: 0 };
      let text = "";
      const toolTurns: ChatMessage[] = [];
      // The open provider stream, so a failure can close it.
      let chunks: AsyncIterator<string> | undefined;
      // A round is open from its stream opening until finalize() has
      // added its usage; a failure in between leaves its tokens unknown.
      let roundOpen = false;
      try {
        for (let round = 0; ; round++) {
          if (disconnected) throw new Error("Client disconnected");
          const opened = await openWithFallback(
            run,
            (m) => open(m, toolTurns),
            attempts,
          );
          const { handle, first, model } = opened;
          chunks = opened.chunks;
          roundOpen = true;
          usage.model = model;
          let held = runTool !== undefined && round < MAX_TOOL_ROUNDS;
          text = "";
          for (let r = first; !r.done; r = await opened.chunks.next()) {
            if (disconnected) throw new Error("Client disconnected");
            text += r.value;
            if (!held) {
              pushChunk(r.value);
            } else if (/^\s*[^\s{`]/.test(text)) {
              held = false; // plain text: release what was held
              pushChunk(text);
            }
          }
          const final = await handle.finalize();
          roundOpen = false;
          usage.inputTokens += final.inputTokens;
          usage.outputTokens += final.outputTokens;
          usage.model = final.model;
          const call = held ? parseToolCall(text) : null;
          if (call && runTool) {
            push({ tool: call.tool });
            toolTurns.push(
              { role: "assistant", content: text.trim() },
              {
                role: "user",
                content: `Tool result for ${call.tool}:\n${await runTool(call)}`,
              },
            );
            continue;
          }
          if (held) pushChunk(text);
          break;
        }
        completed = true;
        const latencyMs = await run.succeed(usage, attempts);
        await onComplete?.(text, usage);
        push({ done: true, requestId: run.requestId, ...usage, latencyMs });
      } catch (err) {
        // return() runs the stream's finally blocks, which cancel the
        // provider's response body. Best effort.
        void Promise.resolve()
          .then(() => chunks?.return?.())
          .catch(() => {});
        if (!completed) {
          // Usage covers finalized rounds. The failed round's is unknown;
          // when it is charged, estimate it from the prompt and the text
          // delivered so the logged cost isn't ~$0.
          if (delivered && roundOpen) {
            usage.inputTokens += estimateTokens(
              run.promptChars +
                toolTurns.reduce((n, t) => n + t.content.length, 0),
            );
            usage.outputTokens += estimateTokens(text.length);
          }
          const friendly = await run.fail(
            disconnected
              ? Object.assign(new Error("Client disconnected"), {
                  errorCode: "client_disconnected",
                })
              : err,
            usage,
            delivered,
          );
          if (delivered) await onComplete?.(text, usage).catch(() => {});
          try {
            push({ error: friendly.message });
          } catch {
            // Client already gone.
          }
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by a disconnect.
        }
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
