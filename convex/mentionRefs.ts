/**
 * Shared parser for `@[Name](userId)` comment-body mention tokens.
 * Both the server-side notifier (`convex/comments.ts`) and the
 * client-side renderer (`website/.../mention-input.tsx`) import
 * from here so a future rename (e.g. adding an email field to the
 * token) touches one file.
 *
 * Encoding:
 *   `@[Display Name](userId-string) `
 *
 * Rules:
 *   - The name capture escapes `]` as `❵` (a lookalike char)
 *     at commit time via `encodeMentionName` so the greedy
 *     `[^\]]+` regex can't be broken by a display name containing
 *     a bracket. `decodeMentionName` reverses that at render time.
 *   - The id capture is `[A-Za-z0-9_-]+` — Convex ids never contain
 *     `)` but we're strict anyway so a hand-crafted body can't
 *     smuggle in an arbitrary regex-breaking string.
 */

/** Char we swap in for `]` inside names so the regex holds. */
const RSQB_SUBSTITUTE = "❵";

/**
 * Encode a workspace member's display name for embedding in a
 * mention token. Idempotent for names without `]`.
 */
export function encodeMentionName(name: string): string {
  return name.replace(/\]/g, RSQB_SUBSTITUTE);
}

export function decodeMentionName(encoded: string): string {
  return encoded.replace(new RegExp(RSQB_SUBSTITUTE, "g"), "]");
}

/** Regex-safe pattern used by both parser call sites. */
export const MENTION_TOKEN_RX = /@\[([^\]]+)\]\(([A-Za-z0-9_-]+)\)/g;

export type MentionRef = { name: string; userId: string };

/**
 * Extract every mention token from a comment body. Returns raw
 * `userId` strings — callers should validate the ids against Convex
 * (`ctx.db.normalizeId("users", ...)`) before using them as table
 * keys since a hand-crafted body may contain non-ids that match
 * the regex shape but not the id encoding.
 */
export function parseMentionRefs(body: string): MentionRef[] {
  const out: MentionRef[] = [];
  const rx = new RegExp(MENTION_TOKEN_RX.source, "g");
  let m: RegExpExecArray | null;
  while ((m = rx.exec(body)) !== null) {
    const name = decodeMentionName(m[1] ?? "");
    const userId = (m[2] ?? "").trim();
    if (userId.length === 0) continue;
    out.push({ name, userId });
  }
  return out;
}

/** Build a token from a name + userId (used by the client picker). */
export function buildMentionToken(name: string, userId: string): string {
  return `@[${encodeMentionName(name)}](${userId})`;
}
