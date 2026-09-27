import { CONVEX_URL } from "./config"

const SITE_URL = CONVEX_URL.replace(".convex.cloud", ".convex.site")

/**
 * Stream one assistant reply from `/ai/chat/stream` (the website's chat
 * endpoint), authenticated with the extension token. The server saves
 * both turns. Frames: `{chunk}`, `{tool}`, `{done}`, `{error}`.
 * Resolves with the full reply; rejects with a user-facing message.
 */
export async function streamChat(args: {
  token: string
  conversationId: string
  message: string
  onText: (text: string) => void
}): Promise<string> {
  const res = await fetch(`${SITE_URL}/ai/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversationId: args.conversationId,
      userMessage: args.message,
      extensionToken: args.token
    })
  })
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as {
      error?: string
    } | null
    throw new Error(
      res.status === 401
        ? "Your extension session expired. Reconnect from Settings."
        : (body?.error ?? "AI service is unavailable right now.")
    )
  }
  return readSse(res.body, args.onText)
}

/**
 * Read a `streamAiRun` SSE body (`{chunk}` frames, then `{done}` or
 * `{error}`). Calls `onText` with the text so far; resolves with the
 * full text; rejects with the server's `{error}` message.
 */
export async function readSse(
  body: ReadableStream<Uint8Array>,
  onText: (text: string) => void
): Promise<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let text = ""
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const frames = buffer.split("\n\n")
    buffer = frames.pop() ?? ""
    for (const frame of frames) {
      const line = frame.trim()
      if (!line.startsWith("data:")) continue
      let payload: { chunk?: string; error?: string }
      try {
        payload = JSON.parse(line.slice(5))
      } catch {
        continue
      }
      if (payload.error) throw new Error(payload.error)
      if (payload.chunk) {
        text += payload.chunk
        onText(text)
      }
    }
  }
  return text
}
