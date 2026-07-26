import { TOKEN_STORAGE_KEY } from "./config"

export async function getStoredToken(): Promise<string | null> {
  return new Promise((resolve) => {
    chrome.storage.local.get(TOKEN_STORAGE_KEY, (items) => {
      const value = items?.[TOKEN_STORAGE_KEY]
      resolve(typeof value === "string" && value.length > 0 ? value : null)
    })
  })
}

export async function setStoredToken(token: string): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [TOKEN_STORAGE_KEY]: token }, () => resolve())
  })
}

export async function clearStoredToken(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.remove(TOKEN_STORAGE_KEY, () => resolve())
  })
}

export function watchStoredToken(
  cb: (token: string | null) => void
): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string
  ) => {
    if (area !== "local" || !(TOKEN_STORAGE_KEY in changes)) return
    const next = changes[TOKEN_STORAGE_KEY].newValue
    cb(typeof next === "string" && next.length > 0 ? next : null)
  }
  chrome.storage.onChanged.addListener(listener)
  return () => chrome.storage.onChanged.removeListener(listener)
}
