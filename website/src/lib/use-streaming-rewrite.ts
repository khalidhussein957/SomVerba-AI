"use client";


import { usePostgresSession } from "./postgres/session";
import { useCallback, useEffect, useRef, useState } from "react";
import { readSse } from "./sse";
import { errorMessage } from "@/lib/utils";

/**
 * Client hook for the streaming rewrite endpoint at
 * /api/postgres/ai/stream.
 *
 * Returns a `run` function that opens an SSE-style stream, appends
 * each chunk to `partial`, and resolves `state` to "done" (with
 * metadata) or "error" (with a friendly message). Callers can
 * `abort()` to cancel a request mid-stream.
 *
 * The endpoint is authenticated with the current PostgreSQL session.
 * If authentication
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
  const token = usePostgresSession().data?.user.id;
  const [status, setStatus] = useState<StreamStatus>({ kind: "idle" });
  const [partial, setPartial] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const abort = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStatus({kind:"idle"});
  }, []);

  useEffect(() => () => { abortRef.current?.abort(); abortRef.current = null; }, [token]);
  const run = useCallback(
    async (args: {
      text: string;
      intent: RewriteIntent;
      hint?: string;
      documentId?: string;
      workspaceId?: string;
      includeResearch?: boolean;
    }) => {
      if (!token) {
        setStatus({ kind: "error", message: "Not signed in." });
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setStatus({ kind: "streaming" });
      setPartial("");

      let response: Response;
      try {
        response = await fetch("/api/postgres/ai/stream", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",

          },
          body: JSON.stringify({requestId:crypto.randomUUID(),feature:args.intent,text:args.text,hint:args.hint,documentId:args.documentId,workspaceId:args.workspaceId,includeResearch:args.includeResearch}),
          signal: controller.signal,
        });
      } catch (err) {
        if (abortRef.current !== controller) return;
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

      if (abortRef.current !== controller) return;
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
          if (abortRef.current !== controller) return;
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
        if (abortRef.current !== controller) return;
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

      if (abortRef.current !== controller) return;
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
