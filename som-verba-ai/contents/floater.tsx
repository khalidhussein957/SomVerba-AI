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
 * or only after `Ctrl+Shift+S`.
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

const KEYBOARD_SHORTCUT = { key: "s", ctrl: true, shift: true }

export default function Floater() {
  const [token, setToken] = useState<string | null>(null)
  const [activation, setActivation] = useState<ActivationMode>("auto")
  const [hostEnabled, setHostEnabled] = useState<boolean>(true)

  // Selection + open state
  const [selection, setSelection] = useState<ActiveSelection | null>(null)
  const [open, setOpen] = useState(false)

  // Streaming result state
  const [running, setRunning] = useState<StreamIntent | null>(null)
  const [result, setResult] = useState<StreamState>({ kind: "idle" })
  const cancelRef = useRef<null | (() => void)>(null)

  // Load prefs + token on mount and subscribe to changes.
  useEffect(() => {
    void getStoredToken().then((t) => {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToken(t)
    })
    void getSitePrefs().then((prefs) => {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActivation(prefs.activation)
    })
    void isHostEnabled(window.location.hostname).then((enabled) => {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHostEnabled(enabled)
    })
    const unwatchToken = watchStoredToken(setToken)
    const unwatchPrefs = watchSitePrefs((prefs) => {
      setActivation(prefs.activation)
      setHostEnabled(!prefs.disabledHosts.includes(window.location.hostname))
    })
    return () => {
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

  // Keyboard shortcut — Ctrl+Shift+S opens the floater regardless
  // of activation mode.
  useEffect(() => {
    if (!hostEnabled) return
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() === KEYBOARD_SHORTCUT.key &&
        e.ctrlKey === KEYBOARD_SHORTCUT.ctrl &&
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

  // Compute the floater position (anchor above the selection rect).
  const style = useMemo<React.CSSProperties>(() => {
    if (!selection) return { display: "none" }
    const rect = selection.rect
    const top = window.scrollY + rect.top - 44
    const left = window.scrollX + rect.left
    return {
      top: `${Math.max(4, top)}px`,
      left: `${Math.max(4, left)}px`,
    }
  }, [selection])

  const runAction = (intent: StreamIntent) => {
    if (!token) {
      setResult({
        kind: "error",
        message: "Sign in to SomVerba from the extension popup first.",
      })
      return
    }
    if (!selection) return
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
    if (!selection || result.kind !== "done") return
    const ok = replaceSelection(selection.target, result.text)
    if (!ok) return
    setOpen(false)
    setResult({ kind: "idle" })
    setSelection(null)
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
      className="somverba-floater-root"
      style={style}
      // Prevent clicks inside the floater from clearing the browser
      // selection in the underlying page.
      onMouseDown={(e) => e.preventDefault()}
    >
      {result.kind === "idle" && (
        <div className="somverba-floater-bar">
          <span className="somverba-brand">SomVerba</span>
          {ACTIONS.map((a) => (
            <button
              key={a.intent}
              type="button"
              disabled={running !== null}
              onClick={() => runAction(a.intent)}
              title={a.hint}
            >
              {running === a.intent ? "…" : a.label}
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
