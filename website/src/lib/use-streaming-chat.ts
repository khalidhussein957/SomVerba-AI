"use client";

import type { Id } from "@convex/_generated/dataModel";
import { useAuthToken } from "@convex-dev/auth/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { convexSiteUrl, readSse } from "./sse";
import { errorMessage } from "@/lib/utils";

/**
 * Client hook for the streaming chat endpoint at
 * <deployment>.convex.site/ai/chat/stream.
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

export function useStreamingChat(conversationId: Id<"conversations"> | null) {
  const token = useAuthToken();
  const [streams, setStreams] = useState<Record<string, StreamState>>({});
  const controllers = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const active = controllers.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      active.clear();
    };
  }, []);

  const run = useCallback(
    async (args: {
      conversationId: Id<"conversations">;
      userMessage: string;
    }): Promise<ChatStreamStatus> => {
      const id = args.conversationId;
      controllers.current.get(id)?.abort();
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
      const siteOrigin = convexSiteUrl();
      if (!siteOrigin) {
        return end({ kind: "error", message: "Convex URL not configured." });
      }

      update({ status: { kind: "streaming" }, partial: "", requestId: undefined, tool: null });

      let response: Response;
      try {
        response = await fetch(`${siteOrigin}/ai/chat/stream`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(args),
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

  return { run, ...(conversationId ? streams[conversationId] ?? idle : idle) };
}
