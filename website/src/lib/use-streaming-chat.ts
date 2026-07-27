"use client";

import type { Id } from "@convex/_generated/dataModel";
import { useAuthToken } from "@convex-dev/auth/react";
import { useCallback, useRef, useState } from "react";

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
      const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
      if (!convexUrl) {
        setStatus({ kind: "error", message: "Convex URL not configured." });
        return;
      }
      const siteOrigin = convexUrl.replace(
        /\.convex\.cloud$/,
        ".convex.site",
      );

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus({ kind: "streaming" });
      setPartial("");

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
          message: err instanceof Error ? err.message : "Network error",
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

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let accumulated = "";
      let final: {
        model: string;
        inputTokens: number;
        outputTokens: number;
        latencyMs: number;
      } | null = null;
      let errored: string | null = null;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const line = frame.trim();
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload) continue;
            try {
              const parsed = JSON.parse(payload) as {
                chunk?: string;
                done?: boolean;
                error?: string;
                model?: string;
                inputTokens?: number;
                outputTokens?: number;
                latencyMs?: number;
              };
              if (parsed.error) {
                errored = parsed.error;
              } else if (parsed.done) {
                final = {
                  model: parsed.model ?? "",
                  inputTokens: parsed.inputTokens ?? 0,
                  outputTokens: parsed.outputTokens ?? 0,
                  latencyMs: parsed.latencyMs ?? 0,
                };
              } else if (typeof parsed.chunk === "string") {
                accumulated += parsed.chunk;
                setPartial(accumulated);
              }
            } catch {
              /* skip malformed frame */
            }
          }
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          setStatus({ kind: "idle" });
          return;
        }
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : "Stream error",
        });
        return;
      }

      if (errored) setStatus({ kind: "error", message: errored });
      else if (final) setStatus({ kind: "done", ...final });
      else setStatus({ kind: "error", message: "Stream ended unexpectedly" });
    },
    [token],
  );

  return { run, abort, status, partial };
}
