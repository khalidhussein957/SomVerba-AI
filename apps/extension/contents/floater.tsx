import cssText from "data-text:./floater.css"
import type { PlasmoCSConfig, PlasmoGetStyle } from "plasmo"
import { useEffect, useMemo, useRef, useState } from "react"

import { getStoredToken, watchStoredToken } from "~lib/session"
import {
  getActiveSelection,
  type ActiveSelection,
} from "~lib/selection"
import { replaceSelection } from "~lib/replace"
import {
  streamRewrite,
  type StreamIntent,
  type StreamState,
} from "~lib/rewrite-stream"
import {
  getSitePrefs,
  isHostEnabled,
  watchSitePrefs,
  type ActivationMode,
} from "~lib/site-prefs"
import { onSpaRouteChange } from "~lib/route-change"
import { WEB_URL } from "~lib/config"

/**
 * Universal SomVerba AI floater. Injected into every page (except
 * the extension's own popup + the SomVerba web app) via Plasmo's
 * content-script convention.
 *
 * Two-stage UI:
 *   1. Compact floating action bar that appears above the active
 *      selection. Buttons: Improve / Fix / Rewrite / Shorten /
 *      Expand.
 *   2. Result popover that streams the AI rewrite live, with
 *      Accept / Replace / Copy / Discard actions.
 *
 * Respects the site-prefs store: hosts explicitly disabled by the
 * user won't mount the floater. Activation mode (`auto` vs
 * `shortcut`) controls whether the bar appears on every selection
 * or only after `Alt+Shift+S`.
 */

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  exclude_matches: [
    "*://*.somverba.ai/*",
    "http://localhost:3000/*",
  ],
  run_at: "document_idle",
  all_frames: false,
}

export const getStyle: PlasmoGetStyle = () => {
  const style = document.createElement("style")
  style.textContent = cssText
  return style
}

const ACTIONS: { intent: StreamIntent; label: string; hint: string }[] = [
  { intent: "improve", label: "Improve", hint: "Sharper phrasing" },
  { intent: "fix", label: "Fix", hint: "Grammar + spelling only" },
  { intent: "rewrite", label: "Rewrite", hint: "New phrasing" },
  { intent: "shorten", label: "Shorten", hint: "Trim length" },
  { intent: "expand", label: "Expand", hint: "Add substance" },
]

// Alt+Shift+S — avoids Firefox's Ctrl+Shift+S (Toggle Reader View)
// clash while staying two-key + memorable. Documented in the popup.
const KEYBOARD_SHORTCUT = { key: "s", alt: true, shift: true }

// `exclude_matches` must be static, so it can't follow WEB_URL. Bail at
// runtime too, so the floater never mounts inside the web app itself.
const IS_WEB_APP = window.location.origin === new URL(WEB_URL).origin

export default function Floater() {
  return IS_WEB_APP ? null : <FloaterInner />
}

function FloaterInner() {
  const [token, setToken] = useState<string | null>(null)
  const [activation, setActivation] = useState<ActivationMode>("auto")
  const [hostEnabled, setHostEnabled] = useState<boolean>(true)

  // Selection + open state. `selection` is the visible state used by
  // the render loop; `pinnedSelection` is a ref-cached copy taken the
  // moment the user clicks an action button, so the replacement path
  // doesn't depend on the live browser selection (which some sites,
  // notably Notion + Gmail, clear via capture-phase focus handlers
  // before our mousedown preventDefault fires).
  const [selection, setSelection] = useState<ActiveSelection | null>(null)
  const pinnedSelection = useRef<ActiveSelection | null>(null)
  const [open, setOpen] = useState(false)

  // Streaming result state
  const [running, setRunning] = useState<StreamIntent | null>(null)
  const [result, setResult] = useState<StreamState>({ kind: "idle" })
  const cancelRef = useRef<null | (() => void)>(null)

  // Load prefs + token on mount and subscribe to changes. All three
  // async reads land in one effect so the linter's set-state-in-
  // effect rule fires once for the block instead of three times.
  useEffect(() => {
    let cancelled = false
    void Promise.all([
      getStoredToken(),
      getSitePrefs(),
      isHostEnabled(window.location.hostname),
    ]).then(([t, prefs, enabled]) => {
      if (cancelled) return
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToken(t)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActivation(prefs.activation)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHostEnabled(enabled)
    })
    const unwatchToken = watchStoredToken(setToken)
    const unwatchPrefs = watchSitePrefs((prefs) => {
      setActivation(prefs.activation)
      // Re-run the base-domain-aware host check so a user disabling
      // `example.com` from another tab immediately disables every
      // `*.example.com` subdomain too.
      void isHostEnabled(window.location.hostname).then(setHostEnabled)
    })
    return () => {
      cancelled = true
      unwatchToken()
      unwatchPrefs()
    }
  }, [])

  // Selection listener — updates the anchor for the action bar.
  useEffect(() => {
    if (!hostEnabled) return
    const onSelection = () => {
      const next = getActiveSelection()
      setSelection(next)
      if (next === null && activation === "auto") setOpen(false)
      else if (next !== null && activation === "auto") setOpen(true)
    }
    document.addEventListener("selectionchange", onSelection)
    return () => document.removeEventListener("selectionchange", onSelection)
  }, [hostEnabled, activation])

  // Keyboard shortcut — Alt+Shift+S opens the floater regardless
  // of activation mode.
  useEffect(() => {
    if (!hostEnabled) return
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() === KEYBOARD_SHORTCUT.key &&
        e.altKey === KEYBOARD_SHORTCUT.alt &&
        e.shiftKey === KEYBOARD_SHORTCUT.shift
      ) {
        const next = getActiveSelection()
        if (next) {
          e.preventDefault()
          setSelection(next)
          setOpen(true)
        }
      }
      if (e.key === "Escape") {
        cancelRef.current?.()
        setOpen(false)
        setResult({ kind: "idle" })
      }
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [hostEnabled])

  // Dismiss the floater on SPA route changes (Gmail thread → thread,
  // Notion page → page, GitHub tab clicks) so the stale selection
  // pin doesn't outlive the page it belonged to.
  useEffect(() => {
    return onSpaRouteChange(() => {
      cancelRef.current?.()
      setOpen(false)
      setSelection(null)
      pinnedSelection.current = null
      setResult({ kind: "idle" })
    })
  }, [])

  // Return focus to the underlying page's active element when the
  // floater closes so keyboard users don't get stripped mid-thought.
  const previouslyFocused = useRef<HTMLElement | null>(null)
  const firstButtonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    previouslyFocused.current = document.activeElement as HTMLElement | null
    // Focus the first action after mount so keyboard users can Tab
    // through Improve / Fix / Rewrite / Shorten / Expand.
    const id = window.setTimeout(() => {
      firstButtonRef.current?.focus()
    }, 30)
    return () => {
      window.clearTimeout(id)
      // Restore focus to the caller so the underlying page's caret
      // returns to where the user left off.
      previouslyFocused.current?.focus?.()
    }
  }, [open])

  // Anchor above the selection when there's room; otherwise flip
  // below it. We measure the rendered floater's own height so the
  // offset stays correct as it swaps between the compact action bar
  // and the taller result panel.
  const floaterRef = useRef<HTMLDivElement>(null)
  const [floaterHeight, setFloaterHeight] = useState(44)
  useEffect(() => {
    const el = floaterRef.current
    if (!el) return
    // Observe our own size so re-layouts (compact → result panel)
    // re-anchor cleanly rather than snapping to a stale offset.
    const ro = new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.height ?? el.offsetHeight
      if (next > 0) setFloaterHeight(Math.round(next))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [open, result.kind])

  const style = useMemo<React.CSSProperties>(() => {
    if (!selection) return { display: "none" }
    const rect = selection.rect
    const spaceAbove = rect.top
    const gap = 8
    // Flip below the selection when there isn't enough headroom for
    // the floater + a small gap; keeps the panel from clipping under
    // the browser chrome or a sticky site header.
    const above = spaceAbove > floaterHeight + gap
    const top = above
      ? window.scrollY + rect.top - floaterHeight - gap
      : window.scrollY + rect.bottom + gap
    const left = window.scrollX + rect.left
    return {
      top: `${Math.max(4, top)}px`,
      left: `${Math.max(4, left)}px`,
    }
  }, [selection, floaterHeight])

  const runAction = (intent: StreamIntent) => {
    // Guard: SomVerba only works on http(s) pages. Chrome extensions
    // can inject a content script into data:, blob:, and file:// URLs
    // but the resulting fetch to the application backend is blocked by CSP.
    // Show a helpful error instead of a bewildering network failure.
    const protocol = window.location.protocol
    if (protocol !== "http:" && protocol !== "https:") {
      setResult({
        kind: "error",
        message: "SomVerba only works on http(s) pages.",
      })
      return
    }
    if (!token) {
      setResult({
        kind: "error",
        message: "Sign in to SomVerba from the extension popup first.",
      })
      return
    }
    if (!selection) return
    // Pin the selection so the replacement path uses this snapshot,
    // not the live selection (which may be cleared by the underlying
    // page after the user clicks).
    pinnedSelection.current = selection
    cancelRef.current?.()
    setRunning(intent)
    const handle = streamRewrite({
      token,
      text: selection.text,
      intent,
      onDelta: (state) => {
        setResult(state)
        if (state.kind === "done" || state.kind === "error") {
          setRunning(null)
        }
      },
    })
    cancelRef.current = handle.cancel
  }

  const applyReplacement = () => {
    const target = pinnedSelection.current ?? selection
    if (!target || result.kind !== "done") return
    const ok = replaceSelection(target.target, result.text)
    if (!ok) return
    setOpen(false)
    setResult({ kind: "idle" })
    setSelection(null)
    pinnedSelection.current = null
  }

  const copyResult = async () => {
    if (result.kind !== "done") return
    try {
      await navigator.clipboard.writeText(result.text)
    } catch {
      /* ignore */
    }
  }

  const dismiss = () => {
    cancelRef.current?.()
    setResult({ kind: "idle" })
    setOpen(false)
  }

  if (!hostEnabled || !open || !selection) return null

  return (
    <div
      ref={floaterRef}
      className="somverba-floater-root"
      style={style}
      // Prevent clicks inside the floater from clearing the browser
      // selection in the underlying page. Combined with the pinned
      // selection ref in `runAction`, this covers sites (Gmail,
      // Notion) that clear the selection via capture-phase focus
      // handlers before our mousedown fires.
      onMouseDown={(e) => e.preventDefault()}
    >
      {result.kind === "idle" && (
        <div className="somverba-floater-bar">
          <span className="somverba-brand">SomVerba</span>
          {ACTIONS.map((a, i) => (
            <button
              key={a.intent}
              ref={i === 0 ? firstButtonRef : undefined}
              type="button"
              disabled={running !== null}
              onClick={() => runAction(a.intent)}
              title={a.hint}
            >
              {running === a.intent ? (
                <span className="somverba-dot" aria-hidden />
              ) : (
                a.label
              )}
            </button>
          ))}
          <button
            type="button"
            className="somverba-close"
            onClick={dismiss}
            aria-label="Close"
          >
            ×
          </button>
        </div>
      )}
      {result.kind !== "idle" && (
        <div className="somverba-floater-panel">
          <div className="somverba-floater-header">
            <span className="somverba-brand">SomVerba</span>
            <button
              type="button"
              className="somverba-close"
              onClick={dismiss}
              aria-label="Close"
            >
              ×
            </button>
          </div>
          {result.kind === "loading" && (
            <div className="somverba-floater-body">
              {result.text ? (
                <p className="somverba-preview">{result.text}</p>
              ) : (
                <p className="somverba-loading">Thinking…</p>
              )}
            </div>
          )}
          {result.kind === "done" && (
            <>
              <div className="somverba-floater-body">
                <p className="somverba-preview">{result.text}</p>
              </div>
              <div className="somverba-floater-actions">
                <button
                  type="button"
                  className="somverba-primary"
                  onClick={applyReplacement}
                >
                  Replace
                </button>
                <button type="button" onClick={copyResult}>
                  Copy
                </button>
                <button type="button" onClick={dismiss}>
                  Discard
                </button>
              </div>
            </>
          )}
          {result.kind === "error" && (
            <>
              <div className="somverba-floater-body somverba-error">
                <p>{result.message}</p>
              </div>
              <div className="somverba-floater-actions">
                <button type="button" onClick={dismiss}>
                  Close
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
