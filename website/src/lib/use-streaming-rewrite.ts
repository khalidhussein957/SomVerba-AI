"use client";

import type { Id } from "@convex/_generated/dataModel";
import { useAuthToken } from "@convex-dev/auth/react";
import { useCallback, useRef, useState } from "react";

/**
 * Client hook for the streaming rewrite endpoint at
 * <deployment>.convex.site/ai/rewrite/stream.
 *
 * Returns a `run` function that opens an SSE-style stream, appends
 * each chunk to `partial`, and resolves `state` to "done" (with
 * metadata) or "error" (with a friendly message). Callers can
 * `abort()` to cancel a request mid-stream.
 *
 * The endpoint is authenticated: we grab the Convex Auth JWT via
 * useAuthToken and pass it in the Authorization header. If auth
 * isn't ready yet we return an error immediately rather than
 * silently failing on the server side.
 */
export type StreamStatus =
  | { kind: "idle" }
  | { kind: "streaming" }
  | {
      kind: "done";
      text: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    }
  | { kind: "error"; message: string };

export type RewriteIntent =
  | "improve"
  | "rewrite"
  | "fix"
  | "shorten"
  | "expand"
  | "tone"
  | "ask"
  | "continue"
  | "outline"
  | "humanize"
  | "simplify"
  | "formalize"
  | "professional"
  | "creative"
  | "introduction"
  | "conclusion"
  | "title"
  | "abstract";

export function useStreamingRewrite() {
  const token = useAuthToken();
  const [status, setStatus] = useState<StreamStatus>({ kind: "idle" });
  const [partial, setPartial] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const abort = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const run = useCallback(
    async (args: {
      text: string;
      intent: RewriteIntent;
      hint?: string;
      documentId?: Id<"documents">;
      workspaceId?: Id<"workspaces">;
      includeResearch?: boolean;
    }) => {
      if (!token) {
        setStatus({ kind: "error", message: "Not signed in." });
        return;
      }
      // Derive the httpAction origin from the WS/HTTP client URL. Convex
      // deploys serve httpActions on ".convex.site" instead of the API
      // origin ".convex.cloud", so we swap the suffix explicitly.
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
        response = await fetch(`${siteOrigin}/ai/rewrite/stream`, {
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
        // Server-side JSON error (auth, quota, validation) surfaces here.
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

      // Read the SSE stream. Frames are `data: {...}\n\n`. We buffer
      // partial lines across chunks since a single read can split a
      // frame across boundaries.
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

      if (errored) {
        setStatus({ kind: "error", message: errored });
      } else if (final) {
        setStatus({ kind: "done", text: accumulated, ...final });
      } else {
        setStatus({ kind: "error", message: "Stream ended unexpectedly" });
      }
    },
    [token],
  );

  return { run, abort, status, partial };
}
