/**
 * Shared client helpers for the Convex httpAction SSE endpoints
 * (`/ai/rewrite/stream`, `/ai/chat/stream`).
 */

/** One `data: {...}` frame from the server. */
export type SsePayload = {
  chunk?: string;
  done?: boolean;
  error?: string;
  /** A tool the assistant is running (chat only). */
  tool?: string;
  model?: string;
  requestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
};

/**
 * httpAction origin. Convex serves httpActions on ".convex.site"
 * instead of the API origin ".convex.cloud", so swap the suffix.
 * Null when NEXT_PUBLIC_CONVEX_URL isn't configured.
 */
export function convexSiteUrl(): string | null {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) return null;
  // Explicit for local/self-hosted backends, whose HTTP actions are on
  // a different port rather than a ".convex.site" host.
  return (
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL ??
    convexUrl.replace(/\.convex\.cloud$/, ".convex.site")
  );
}

/**
 * Read `data: {...}\n\n` frames from `res.body`, calling `onEvent` per
 * parsed payload. Buffers frames split across reads; skips malformed
 * ones. Rejects on stream errors (including AbortError).
 */
export async function readSse(
  res: Response,
  onEvent: (payload: SsePayload) => void,
): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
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
      let parsed: SsePayload;
      try {
        parsed = JSON.parse(payload) as SsePayload;
      } catch {
        continue; // skip malformed frame
      }
      onEvent(parsed);
    }
  }
}
