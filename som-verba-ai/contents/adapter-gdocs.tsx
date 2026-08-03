import type { PlasmoCSConfig } from "plasmo"
import { useEffect } from "react"

/**
 * Google Docs adapter. Docs paints its document surface on a
 * `<canvas>` element (since Feb 2021), so `window.getSelection()`
 * returns collapsed inside the doc body — the universal floater
 * has nothing to bind to.
 *
 * This adapter drops a `<meta>` marker in the page head so the
 * popup + future features can detect a Docs page and show a
 * "Docs isn't fully supported yet — copy/paste through the popup"
 * hint. Also serves as the narrow host-permission match for
 * docs.google.com.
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
