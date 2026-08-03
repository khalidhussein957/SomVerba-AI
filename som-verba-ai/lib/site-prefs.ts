/**
 * Per-site + global extension preferences persisted in
 * `chrome.storage.local`. The floater content script reads these on
 * mount to decide whether to activate itself; the popup Settings tab
 * writes them.
 */

const KEY = "somverba_site_prefs"

export type ActivationMode = "auto" | "shortcut"

export type SitePrefs = {
  /** Per-hostname toggle. Missing entry = enabled. */
  disabledHosts: string[]
  /** How the floater surfaces: auto on selection vs Ctrl+Shift+S only. */
  activation: ActivationMode
}

const DEFAULT_PREFS: SitePrefs = {
  disabledHosts: [],
  activation: "auto",
}

export async function getSitePrefs(): Promise<SitePrefs> {
  return new Promise((resolve) => {
    chrome.storage.local.get(KEY, (items) => {
      const raw = items?.[KEY]
      if (raw && typeof raw === "object") {
        resolve({
          disabledHosts: Array.isArray(raw.disabledHosts)
            ? raw.disabledHosts.filter((h: unknown) => typeof h === "string")
            : DEFAULT_PREFS.disabledHosts,
          activation:
            raw.activation === "shortcut" ? "shortcut" : "auto",
        })
      } else {
        resolve(DEFAULT_PREFS)
      }
    })
  })
}

export async function saveSitePrefs(prefs: SitePrefs): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [KEY]: prefs }, () => resolve())
  })
}

export async function isHostEnabled(host: string): Promise<boolean> {
  const prefs = await getSitePrefs()
  return !prefs.disabledHosts.includes(host)
}

export async function toggleHost(host: string, enabled: boolean): Promise<void> {
  const prefs = await getSitePrefs()
  const set = new Set(prefs.disabledHosts)
  if (enabled) set.delete(host)
  else set.add(host)
  await saveSitePrefs({ ...prefs, disabledHosts: Array.from(set) })
}

export function watchSitePrefs(cb: (prefs: SitePrefs) => void): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area !== "local" || !(KEY in changes)) return
    getSitePrefs().then(cb)
  }
  chrome.storage.onChanged.addListener(listener)
  return () => chrome.storage.onChanged.removeListener(listener)
}
