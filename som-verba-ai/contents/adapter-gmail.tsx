import type { PlasmoCSConfig } from "plasmo"
import { useEffect } from "react"

/**
 * Gmail adapter. Gmail's compose window uses a nested iframe on
 * some UI variants, but the newer compose (Aug 2024+) renders the
 * body inline as a `div[contenteditable=true][aria-label="Message
 * Body"]`. The universal floater already handles contenteditable,
 * so this adapter's job is small: add a `data-somverba-editor`
 * marker attribute so the popup + settings surface can highlight
 * "SomVerba active in Gmail" without duplicating detection logic.
 */

export const config: PlasmoCSConfig = {
  matches: ["*://mail.google.com/*"],
  run_at: "document_idle",
}

const GMAIL_COMPOSE_SELECTOR =
  'div[contenteditable="true"][aria-label*="Message Body" i], ' +
  'div[contenteditable="true"][aria-label*="Reply" i]'

export default function GmailAdapter() {
  useEffect(() => {
    const tag = () => {
      for (const el of document.querySelectorAll(GMAIL_COMPOSE_SELECTOR)) {
        if (el instanceof HTMLElement) {
          el.dataset.somverbaEditor = "gmail-compose"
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
