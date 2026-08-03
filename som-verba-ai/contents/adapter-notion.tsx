import type { PlasmoCSConfig } from "plasmo"
import { useEffect } from "react"

/**
 * Notion adapter. Every Notion block is a contenteditable div — the
 * universal floater's selectionchange listener + Range.deleteContents
 * replacement path work out of the box.
 *
 * This adapter tags the notion-page-content root so the popup can
 * confirm "SomVerba active on this page" and so future block-aware
 * features (e.g. "rewrite this whole block") have a stable anchor.
 */

export const config: PlasmoCSConfig = {
  matches: ["*://*.notion.so/*", "*://*.notion.site/*"],
  run_at: "document_idle",
}

export default function NotionAdapter() {
  useEffect(() => {
    const tag = () => {
      const scroller = document.querySelector(
        ".notion-page-content, .notion-frame, [data-block-id]",
      )
      if (scroller instanceof HTMLElement) {
        scroller.dataset.somverbaEditor = "notion"
      }
    }
    tag()
    const observer = new MutationObserver(tag)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return null
}
