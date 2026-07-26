const TOKEN_KEY = "somverba_extension_token"

chrome.runtime.onMessageExternal.addListener(
  (message, _sender, sendResponse) => {
    if (message?.type === "somverba/set-token" && typeof message.token === "string") {
      chrome.storage.local.set({ [TOKEN_KEY]: message.token }, () => {
        sendResponse({ ok: true })
      })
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
