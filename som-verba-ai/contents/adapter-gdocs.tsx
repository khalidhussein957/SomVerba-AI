import type { PlasmoCSConfig } from "plasmo"
import { useEffect } from "react"

/**
 * Google Docs adapter. Docs paints its own document surface on a
 * <canvas> element (as of Feb 2021), so the browser's native text
 * selection APIs don't return anything useful — `window.getSelection`
 * is always collapsed inside the canvas.
 *
 * A full Docs integration would need the sync-clipboard API (copy →
 * paste back), which is a larger scope. This adapter tags the doc
 * surface with a data attribute so the popup can show a "Google
 * Docs isn't fully supported yet — copy/paste through the popup for
 * now" hint instead of silently doing nothing.
 */

export const config: PlasmoCSConfig = {
  matches: ["*://docs.google.com/document/*"],
  run_at: "document_idle",
}

export default function GDocsAdapter() {
  useEffect(() => {
    const marker = document.createElement("meta")
    marker.name = "somverba-docs-limited"
    marker.content = "true"
    document.head.appendChild(marker)
    return () => marker.remove()
  }, [])
  return null
}
