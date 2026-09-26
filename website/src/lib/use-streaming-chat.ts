"use client";

import type { Id } from "@convex/_generated/dataModel";
import { useAuthToken } from "@convex-dev/auth/react";
import { useCallback, useRef, useState } from "react";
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
  | { kind: "error"; message: string };

export function useStreamingChat() {
  const token = useAuthToken();
  const [status, setStatus] = useState<ChatStreamStatus>({ kind: "idle" });
  const [partial, setPartial] = useState("");
  const [tool, setTool] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const abort = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const run = useCallback(
    async (args: {
      conversationId: Id<"conversations">;
      userMessage: string;
    }) => {
      if (!token) {
        setStatus({ kind: "error", message: "Not signed in." });
        return;
      }
      const siteOrigin = convexSiteUrl();
      if (!siteOrigin) {
        setStatus({ kind: "error", message: "Convex URL not configured." });
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus({ kind: "streaming" });
      setPartial("");
      setTool(null);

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
          setStatus({ kind: "idle" });
          return;
        }
        setStatus({
          kind: "error",
          message: errorMessage(err, "Network error"),
        });
        return;
      }

      if (!response.ok || !response.body) {
        try {
          const j = (await response.json()) as { error?: string };
          setStatus({
            kind: "error",
            message: j.error ?? `HTTP ${response.status}`,
          });
        } catch {
          setStatus({ kind: "error", message: `HTTP ${response.status}` });
        }
        return;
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
            setTool(parsed.tool);
          } else if (typeof parsed.chunk === "string") {
            accumulated += parsed.chunk;
            setPartial(accumulated);
          }
        });
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          setStatus({ kind: "idle" });
          return;
        }
        setStatus({
          kind: "error",
          message: errorMessage(err, "Stream error"),
        });
        return;
      }

      if (errored) setStatus({ kind: "error", message: errored });
      else if (final) setStatus({ kind: "done", ...final });
      else setStatus({ kind: "error", message: "Stream ended unexpectedly" });
    },
    [token],
  );

  return { run, abort, status, partial, tool };
}
