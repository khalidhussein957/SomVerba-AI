import { TOKEN_STORAGE_KEY as TOKEN_KEY, WEB_URL } from "~lib/config"
import {exchangeCode} from '~lib/api'

const WEB_ORIGIN = new URL(WEB_URL).origin

chrome.runtime.onMessageExternal.addListener(
  (message, sender, sendResponse) => {
    // externally_connectable already limits senders to WEB_URL, but
    // check again so a manifest mistake can't let another site set or
    // clear the token.
    const origin =
      sender.origin ?? (sender.url ? new URL(sender.url).origin : null)
    if (origin !== WEB_ORIGIN) {
      sendResponse({ ok: false, error: "Untrusted sender" })
      return false
    }
    if (message?.type === "somverba/set-code" && typeof message.code === "string") {
      void exchangeCode(message.code).then(({token})=>chrome.storage.local.set({ [TOKEN_KEY]: token }, () => sendResponse({ ok: true }))).catch(()=>sendResponse({ok:false,error:'Connection code expired or invalid'}))
      return true
    }
    if (message?.type === "somverba/clear-token") {
      chrome.storage.local.remove(TOKEN_KEY, () => {
        sendResponse({ ok: true })
      })
      return true
    }
    sendResponse({ ok: false, error: "Unknown message type" })
    return false
  }
)
