const key = (userId: string) => `somverba:chat-drafts:v1:${encodeURIComponent(userId)}`;

// Drafts stay in this tab and are separated by account and conversation.
export function readChatDrafts(userId: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key(userId)) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, text]) => typeof text === "string"));
  } catch { return {}; }
}

export function saveChatDrafts(userId: string, drafts: Record<string, string>): boolean {
  try {
    const nonempty = Object.fromEntries(Object.entries(drafts).filter(([, text]) => text.length > 0));
    if (Object.keys(nonempty).length) sessionStorage.setItem(key(userId), JSON.stringify(nonempty));
    else sessionStorage.removeItem(key(userId));
    return true;
  } catch { return false; }
}
