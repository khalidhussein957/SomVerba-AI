import type { PlasmoCSConfig } from "plasmo"

/**
 * Notion adapter. Every Notion block is a contenteditable div, so
 * the universal floater already covers it. Adapter's role is a
 * narrow host-permission match so the install prompt names
 * "notion.so" explicitly instead of hiding behind `<all_urls>`.
 */

export const config: PlasmoCSConfig = {
  matches: ["*://*.notion.so/*", "*://*.notion.site/*"],
  run_at: "document_idle",
}

export default function NotionAdapter() {
  return null
}
