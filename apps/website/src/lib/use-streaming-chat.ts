"use client";


import { usePostgresSession } from "./postgres/session";
import { useCallback, useEffect, useRef, useState } from "react";
import { readSse } from "./sse";
import { errorMessage } from "@/lib/utils";

/**
 * Client hook for the streaming chat endpoint at
 * /api/postgres/ai/stream.
 *
 * Same SSE wire protocol as `useStreamingRewrite`. Returns a `run`
 * function that opens the stream and updates `partial` as chunks
 * arrive. When done, `status` resolves to `done` with metadata; the
 * chat page can then rely on the reactive `listMessages` query
 * (which the server-side handler appends into) to render the final
 * assistant turn.
 */
export type ChatStreamStatus =
  | { kind: "idle" }
  | { kind: "streaming" }
  | {
      kind: "done";
      model: string;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    }
  // `sent`: the server accepted the request (and saved the user turn)
  // before failing mid-stream, so resending would duplicate it.
  | { kind: "error"; message: string; sent?: boolean };

type StreamState = {
  status: ChatStreamStatus;
  partial: string;
  requestId?: string;
  tool: string | null;
};
const idle: StreamState = { status: { kind: "idle" }, partial: "", tool: null };

export function useStreamingChat(conversationId: string | null) {
  const token = usePostgresSession().data?.user.id;
  const [streams, setStreams] = useState<Record<string, StreamState>>({});
  const retryRequests = useRef(new Map<string, {text: string; requestId: string}>());
  const controllers = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const active = controllers.current;
    const retries = retryRequests.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      active.clear();
      retries.clear();
    };
  }, [token]);

  const run = useCallback(
    async (args: {
      conversationId: string;
      userMessage: string;
    }): Promise<ChatStreamStatus> => {
      const id = `${token}:${args.conversationId}`;
      if (controllers.current.has(id)) return {kind: "error", message: "Wait for the current reply to finish"};
      const controller = new AbortController();
      controllers.current.set(id, controller);
      const update = (patch: Partial<StreamState>) => {
        if (controllers.current.get(id) !== controller) return;
        setStreams(previous => ({ ...previous, [id]: { ...(previous[id] ?? idle), ...patch } }));
      };
      // Resolve to the final status too: callers awaiting `run` would
      // otherwise read a stale `status` from their render closure.
      const end = (s: ChatStreamStatus) => {
        update({ status: s });
        if (controllers.current.get(id) === controller) controllers.current.delete(id);
        return s;
      };
      if (!token) {
        return end({ kind: "error", message: "Not signed in." });
      }
      update({ status: { kind: "streaming" }, partial: "", requestId: undefined, tool: null });

      // A lost response may still have reserved credits. Reuse its identity on retry.
      const previous = retryRequests.current.get(id);
      const request = previous?.text === args.userMessage ? previous : {text: args.userMessage, requestId: crypto.randomUUID()};
      retryRequests.current.set(id, request);
      let response: Response;
      try {
        response = await fetch("/api/postgres/ai/stream", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",

          },
          body: JSON.stringify({requestId:request.requestId,feature:"chat",conversationId:args.conversationId,text:args.userMessage}),
          signal: controller.signal,
        });
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          return end({ kind: "idle" });
        }
        return end({
          kind: "error",
          message: errorMessage(err, "Network error"),
        });
      }

      if (!response.ok || !response.body) {
        try {
          const j = (await response.json()) as { error?: string };
          return end({
            kind: "error",
            message: j.error ?? `HTTP ${response.status}`,
          });
        } catch {
          return end({ kind: "error", message: `HTTP ${response.status}` });
        }
      }

      retryRequests.current.delete(id);
      let accumulated = "";
      // `as` casts stop TS narrowing these to `null`: they're assigned
      // inside the readSse callback, which control-flow analysis can't see.
      let final = null as {
        model: string;
        inputTokens: number;
        outputTokens: number;
        latencyMs: number;
      } | null;
      let errored = null as string | null;
      try {
        await readSse(response, (parsed) => {
          if (parsed.requestId) update({ requestId: parsed.requestId });
          if (parsed.error) {
            errored = parsed.error;
          } else if (parsed.done) {
            final = {
              model: parsed.model ?? "",
              inputTokens: parsed.inputTokens ?? 0,
              outputTokens: parsed.outputTokens ?? 0,
              latencyMs: parsed.latencyMs ?? 0,
            };
          } else if (parsed.tool) {
            update({ tool: parsed.tool });
          } else if (typeof parsed.chunk === "string") {
            accumulated += parsed.chunk;
            update({ partial: accumulated });
          }
        });
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          return end({ kind: "idle" });
        }
        return end({
          kind: "error",
          message: errorMessage(err, "Stream error"),
          sent: true,
        });
      }

      if (errored) return end({ kind: "error", message: errored, sent: true });
      if (final) return end({ kind: "done", ...final });
      return end({
        kind: "error",
        message: "Stream ended unexpectedly",
        sent: true,
      });
    },
    [token],
  );

  return { run, isStreaming: (id: string) => streams[`${token}:${id}`]?.status.kind === "streaming", ...(conversationId ? streams[`${token}:${conversationId}`] ?? idle : idle) };
}
