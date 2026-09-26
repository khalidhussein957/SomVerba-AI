import { readSse } from "./chat-stream"
import { CONVEX_URL } from "./config"

export type StreamIntent =
  | "improve"
  | "rewrite"
  | "fix"
  | "shorten"
  | "expand"
  | "tone"

export type StreamState =
  | { kind: "idle" }
  | { kind: "loading"; text: string }
  | { kind: "done"; text: string }
  | { kind: "error"; message: string }

/**
 * SSE stream client for the `/ai/rewrite/stream` Convex httpAction.
 * Emits partial tokens as they arrive so the floater can update its
 * preview live. Cancels cleanly via the returned `cancel()` handle.
 *
 * The Convex site host is derived from CONVEX_URL: the httpAction
 * server sits on `<deployment>.convex.site` (not `.convex.cloud`),
 * so we swap the subdomain here.
 */

const SITE_URL = CONVEX_URL.replace(".convex.cloud", ".convex.site")

export function streamRewrite(args: {
  token: string
  text: string
  intent: StreamIntent
  hint?: string
  onDelta: (state: StreamState) => void
}): { cancel: () => void } {
  const controller = new AbortController()

  const run = async () => {
    args.onDelta({ kind: "loading", text: "" })
    try {
      const res = await fetch(`${SITE_URL}/ai/rewrite/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: args.text,
          intent: args.intent,
          hint: args.hint,
          extensionToken: args.token,
        }),
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        args.onDelta({
          kind: "error",
          message:
            res.status === 401 || res.status === 403
              ? "Your extension session expired. Reconnect from the popup."
              : res.status === 429
                ? "Slow down a bit — try again in a few seconds."
                : "AI service is unavailable right now.",
        })
        return
      }
      let text: string
      try {
        text = await readSse(res.body, (partial) =>
          args.onDelta({ kind: "loading", text: partial })
        )
      } catch (err) {
        // Network drops (TypeError) and aborts go to the outer handler;
        // anything else is the server's `{error}` frame.
        if (err instanceof TypeError || (err as Error).name === "AbortError")
          throw err
        args.onDelta({ kind: "error", message: (err as Error).message })
        return
      }
      args.onDelta({ kind: "done", text })
    } catch (err) {
      if ((err as Error).name === "AbortError") return
      // Distinguish common failure modes so users get actionable
      // messages instead of the generic "couldn't reach" catch-all:
      //   - TypeError: fetch failed / CORS blocked / offline
      //   - Anything else: log the raw message to the console for
      //     support triage.
      const raw = err instanceof Error ? err.message : String(err)
      if (typeof console !== "undefined") {
        console.warn("[SomVerba] stream error:", raw)
      }
      const online =
        typeof navigator !== "undefined" ? navigator.onLine : true
      args.onDelta({
        kind: "error",
        message: online
          ? "Couldn't reach SomVerba — the server may be blocked by the site's CSP."
          : "You appear to be offline.",
      })
    }
  }
  void run()
  return {
    cancel: () => controller.abort(),
  }
}
