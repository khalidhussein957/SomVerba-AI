import type { PlasmoCSConfig } from "plasmo"

/**
 * LinkedIn adapter. Post + message composers are both
 * `contenteditable=true role=textbox`, handled by the universal
 * floater. Adapter's role: narrow host-permission match so the
 * install prompt lists "linkedin.com" explicitly.
 */

export const config: PlasmoCSConfig = {
  matches: ["*://*.linkedin.com/*"],
  run_at: "document_idle",
}

export default function LinkedInAdapter() {
  return null
}
