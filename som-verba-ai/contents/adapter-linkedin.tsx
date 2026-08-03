import type { PlasmoCSConfig } from "plasmo"
import { useEffect } from "react"

/**
 * LinkedIn adapter. The post-composer and message-composer are both
 * `div[contenteditable=true][role=textbox]`. The universal floater
 * handles both. This adapter tags them for future analytics /
 * "SomVerba is active on this composer" surfaces in the popup.
 */

export const config: PlasmoCSConfig = {
  matches: ["*://*.linkedin.com/*"],
  run_at: "document_idle",
}

const LI_COMPOSER =
  'div[contenteditable="true"][role="textbox"], ' +
  '.ql-editor[contenteditable="true"]'

export default function LinkedInAdapter() {
  useEffect(() => {
    const tag = () => {
      for (const el of document.querySelectorAll(LI_COMPOSER)) {
        if (el instanceof HTMLElement) {
          el.dataset.somverbaEditor = "linkedin-composer"
        }
      }
    }
    tag()
    const observer = new MutationObserver(tag)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return null
}
