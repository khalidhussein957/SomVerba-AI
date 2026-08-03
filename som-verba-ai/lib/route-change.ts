/**
 * Fire a callback whenever the top-level URL changes inside an SPA.
 * Covers all three routing paths: hash changes (`hashchange`), the
 * back/forward buttons (`popstate`), and history.pushState /
 * replaceState calls (which don't emit an event of their own, so we
 * monkey-patch them once to emit a synthetic `somverba-route` event).
 *
 * Idempotent: mounting from multiple places (floater + adapters)
 * shares one patch instead of stacking wrappers.
 */
export function onSpaRouteChange(cb: () => void): () => void {
  patchHistoryOnce()
  const onHash = () => cb()
  const onPop = () => cb()
  const onRoute = () => cb()
  window.addEventListener("hashchange", onHash)
  window.addEventListener("popstate", onPop)
  window.addEventListener("somverba-route", onRoute)
  return () => {
    window.removeEventListener("hashchange", onHash)
    window.removeEventListener("popstate", onPop)
    window.removeEventListener("somverba-route", onRoute)
  }
}

const PATCH_FLAG = "__somverbaHistoryPatched" as const

function patchHistoryOnce() {
  if (typeof window === "undefined") return
  const flagHolder = window as unknown as Record<string, unknown>
  if (flagHolder[PATCH_FLAG]) return
  flagHolder[PATCH_FLAG] = true
  const emit = () => window.dispatchEvent(new Event("somverba-route"))
  const push = history.pushState
  const replace = history.replaceState
  history.pushState = function (...args) {
    const rv = push.apply(this, args as Parameters<typeof push>)
    emit()
    return rv
  }
  history.replaceState = function (...args) {
    const rv = replace.apply(this, args as Parameters<typeof replace>)
    emit()
    return rv
  }
}
