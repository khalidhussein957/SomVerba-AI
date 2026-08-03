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

/**
 * Normalise a hostname to its base domain (roughly eTLD+1) so
 * `disabledHosts` entries don't need an entry per subdomain. This
 * is a heuristic — a real publicsuffix parser would handle .co.uk
 * / .com.au correctly, but the cost/benefit of shipping the full
 * public-suffix list to a browser extension isn't worth it here.
 *
 * The heuristic: strip everything before the last two labels
 * (`sub.example.com` → `example.com`), unless the last two labels
 * are a known two-part TLD, in which case keep the last three.
 */
const TWO_PART_TLDS = new Set([
  "co.uk", "com.au", "co.nz", "co.jp", "co.kr", "co.in", "co.za",
  "com.br", "com.mx", "com.tr", "com.sg", "org.uk", "gov.uk",
  "ac.uk", "ne.jp", "or.jp", "or.kr",
])

export function baseHost(hostname: string): string {
  const labels = hostname.split(".").filter(Boolean)
  if (labels.length <= 2) return hostname
  const lastTwo = labels.slice(-2).join(".")
  if (TWO_PART_TLDS.has(lastTwo)) {
    return labels.slice(-3).join(".")
  }
  return lastTwo
}

/**
 * `isHostEnabled(host)` returns false when the host — or its base
 * domain — has been disabled by the user. Matches disabled entries
 * against both the exact hostname and the base-domain form so users
 * can disable a whole company (`example.com`) in one click without
 * enumerating every subdomain.
 */
export async function isHostEnabled(host: string): Promise<boolean> {
  const prefs = await getSitePrefs()
  const base = baseHost(host)
  return !prefs.disabledHosts.includes(host) && !prefs.disabledHosts.includes(base)
}

export async function toggleHost(host: string, enabled: boolean): Promise<void> {
  const prefs = await getSitePrefs()
  const set = new Set(prefs.disabledHosts)
  const base = baseHost(host)
  if (enabled) {
    set.delete(host)
    set.delete(base)
  } else {
    // Disable the base domain so subdomains are covered too.
    set.add(base)
  }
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
