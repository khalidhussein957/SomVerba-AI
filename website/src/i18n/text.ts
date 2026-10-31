// Stable message keys keep punctuation in source copy out of next-intl's key syntax.
export function messageKey(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return "m" + (hash >>> 0).toString(36);
}
export function translate(
  messages: Record<string, unknown>,
  text: string,
): string {
  const value = messages[messageKey(text.trim())];
  return typeof value === "string" ? text.replace(text.trim(), value) : text;
}
