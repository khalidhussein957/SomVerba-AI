import type { PlasmoCSConfig } from "plasmo"

/**
 * Gmail adapter. The universal `floater.tsx` content script already
 * handles contenteditable + input surfaces, so no per-element work
 * is needed here — Gmail's compose body is a plain
 * `div[contenteditable=true]` that the floater picks up on selection.
 *
 * The adapter exists purely to lock a narrow host-permission match
 * (mail.google.com only) so users see a concrete site name in the
 * install prompt instead of `<all_urls>` for every site adapter.
 * No React body — Plasmo still wires the manifest entry from
 * `config.matches`.
 */

export const config: PlasmoCSConfig = {
  matches: ["*://mail.google.com/*"],
  run_at: "document_idle",
}

export default function GmailAdapter() {
  return null
}
