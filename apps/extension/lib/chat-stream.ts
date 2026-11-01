import {readSse} from "./sse"
import { API_URL } from "./config"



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
  const res = await fetch(`${API_URL}/chat/stream`, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${args.token}` },
    body: JSON.stringify({
      conversationId: args.conversationId,
      text: args.message,
      requestId: crypto.randomUUID()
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

export {readSse} from "./sse"
