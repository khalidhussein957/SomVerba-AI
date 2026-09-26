"use client";

import type { Id } from "@convex/_generated/dataModel";
import { useAuthToken } from "@convex-dev/auth/react";
import { useCallback, useRef, useState } from "react";
import { convexSiteUrl, readSse } from "./sse";
import { errorMessage } from "@/lib/utils";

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
      /** Sent back with feedback (api.ai.feedback.record). */
      requestId: string;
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
          message: errorMessage(err, "Network error"),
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

      let accumulated = "";
      // `as` casts stop TS narrowing these to `null`: they're assigned
      // inside the readSse callback, which control-flow analysis can't see.
      let final = null as {
        requestId: string;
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
              requestId: parsed.requestId ?? "",
              model: parsed.model ?? "",
              inputTokens: parsed.inputTokens ?? 0,
              outputTokens: parsed.outputTokens ?? 0,
              latencyMs: parsed.latencyMs ?? 0,
            };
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
