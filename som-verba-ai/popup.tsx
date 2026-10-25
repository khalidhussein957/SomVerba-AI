import { useCallback, useEffect, useMemo, useState } from "react"

import iconUrl from "data-base64:~assets/icon.png"

import { streamChat } from "./lib/chat-stream"
import { WEB_URL } from "./lib/config"
import {
  fetchUserForToken,
  exchangeCode,
  openChat,
  revokeExtensionToken,
  runRewrite,
  type ChatMessage,
  type ExtensionUser,
  type RewriteIntent
} from "./lib/api"
import {
  clearStoredToken,
  getStoredToken,
  setStoredToken,
  watchStoredToken
} from "./lib/session"
import {
  baseHost,
  getSitePrefs,
  saveSitePrefs,
  type ActivationMode
} from "./lib/site-prefs"

import "./popup.css"

type Action =
  | "Improve"
  | "Rewrite"
  | "Fix Grammar"
  | "Change Tone"
  | "Shorten"
  | "Expand"
type Tab = "home" | "chat" | "research" | "settings"

const quickActions: Action[] = [
  "Improve",
  "Rewrite",
  "Fix Grammar",
  "Change Tone",
  "Shorten",
  "Expand"
]

const actionGlyphs: Record<Action, string> = {
  Improve: "✦",
  Rewrite: "↻",
  "Fix Grammar": "✓",
  "Change Tone": "◉",
  Shorten: "≡",
  Expand: "↗"
}

const actionIntents: Record<Action, RewriteIntent> = {
  Improve: "improve",
  Rewrite: "rewrite",
  "Fix Grammar": "fix",
  "Change Tone": "tone",
  Shorten: "shorten",
  Expand: "expand"
}

/**
 * Try to replace the current text selection in the active tab with the
 * given replacement. Runs a self-contained function via
 * chrome.scripting.executeScript — it can't import `lib/replace.ts`
 * because injected functions execute in the tab's isolated world with
 * no access to the extension's own module graph.
 *
 * The injected function mirrors `lib/replace.ts` (setRangeText for
 * inputs, execCommand("insertText") with Range fallback for
 * contenteditable). If we ever change the primary logic, keep the
 * two in sync — see the comment in `lib/replace.ts`.
 *
 * Falls back to writing the replacement to the clipboard when the
 * tab isn't scriptable (chrome://, edge://, view-source://, etc.).
 */
async function replaceSelectionInActiveTab(replacement: string) {
  try {
    const tabs = await chrome.tabs.query({
      active: true,
      currentWindow: true
    })
    const tabId = tabs[0]?.id
    if (!tabId) throw new Error("no tab")
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [replacement],
      // Kept inline (not imported from lib/replace) because
      // chrome.scripting.executeScript serialises the function into
      // the target page's isolated world — extension modules aren't
      // available there.
      func: (text: string) => {
        const active = document.activeElement as
          | HTMLInputElement
          | HTMLTextAreaElement
          | HTMLElement
          | null
        if (
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement
        ) {
          const start = active.selectionStart ?? 0
          const end = active.selectionEnd ?? 0
          // "select" mirrors lib/replace so the caret behaviour matches
          // (the replaced range is left selected for further edits).
          active.setRangeText(text, start, end, "select")
          active.dispatchEvent(new Event("input", { bubbles: true }))
          active.dispatchEvent(new Event("change", { bubbles: true }))
          return true
        }
        // contenteditable / general selection — prefer execCommand
        // for undo-stack fidelity, fall back to Range replacement.
        if (active && "isContentEditable" in active && active.isContentEditable) {
          active.focus()
        }
        try {
          if (document.execCommand("insertText", false, text)) return true
        } catch {
          /* insertText unavailable — fall through */
        }
        const selection = window.getSelection()
        if (selection && selection.rangeCount > 0) {
          const range = selection.getRangeAt(0)
          range.deleteContents()
          range.insertNode(document.createTextNode(text))
          selection.collapseToEnd()
          return true
        }
        return false
      }
    })
    if (!result) {
      await navigator.clipboard?.writeText(replacement)
    }
  } catch {
    await navigator.clipboard?.writeText(replacement)
  }
}

const askSuggestions = [
  "Make this more professional",
  "Summarize this in one sentence",
  "Explain this simply"
]

// ─── Brand ─────────────────────────────────────────────────
function Brand({ onClick }: { onClick?: () => void }) {
  return (
    <button className="brand" type="button" onClick={onClick}>
      <img className="brand-mark" src={iconUrl} alt="SomVerba" />
      <span>
        SomVerba <em>AI</em>
      </span>
    </button>
  )
}

// ─── Header ────────────────────────────────────────────────
function Header({
  online,
  onSettings,
  onHome
}: {
  online: boolean
  onSettings: () => void
  onHome: () => void
}) {
  return (
    <header className="header">
      <Brand onClick={onHome} />
      <div className="header-actions">
        <span className={`status ${online ? "" : "offline"}`}>
          <span className="dot" />
          {online ? "Signed in" : "Offline"}
        </span>
        {online && (
          <button
            className="icon-button"
            type="button"
            aria-label="Open settings"
            onClick={onSettings}>
            ⚙
          </button>
        )}
      </div>
    </header>
  )
}

// ─── Footer tabs ───────────────────────────────────────────
function Footer({
  active,
  onNavigate
}: {
  active: Tab
  onNavigate: (tab: Tab) => void
}) {
  const items: { key: Tab; label: string; glyph: string }[] = [
    { key: "home", label: "Home", glyph: "⌂" },
    { key: "chat", label: "Chat", glyph: "✎" },
    { key: "research", label: "Research", glyph: "⌕" },
    { key: "settings", label: "Settings", glyph: "⚙" }
  ]
  return (
    <footer className="footer">
      {items.map(({ key, label, glyph }) => (
        <button
          key={key}
          type="button"
          className={active === key ? "active" : ""}
          onClick={() => onNavigate(key)}>
          <span aria-hidden>{glyph}</span> {label}
        </button>
      ))}
    </footer>
  )
}

// ─── Connect gate ──────────────────────────────────────────
function ConnectGate({
  onConnected
}: {
  onConnected: (token: string) => void
}) {
  const [pending, setPending] = useState(false)
  const [pasted, setPasted] = useState("")
  const [error, setError] = useState<string | null>(null)

  const openConnect = () => {
    setPending(true)
    const extId = chrome.runtime.id
    chrome.tabs.create({
      url: `${WEB_URL}/extension/connect?ext=${extId}`
    })
  }

  const submitPaste = async () => {
    setError(null)
    const trimmed = pasted.trim()
    if (!trimmed) return
    setPending(true)
    try {
      const {token} = await exchangeCode(trimmed)
      const user = await fetchUserForToken(token)
      if (!user) throw new Error("This code is invalid or expired.")
      await setStoredToken(token)
      onConnected(token)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect.")
      setPending(false)
    }
  }

  return (
    <main className="main connect">
      <span className="badge">✦ Connect your account</span>
      <h1>Sign in to unlock your writing assistant.</h1>
      <p className="muted">
        Open SomVerba in a tab, sign in, and confirm the connection. You can
        also paste a connection code below.
      </p>
      <button
        type="button"
        className="button primary wide"
        onClick={openConnect}
        disabled={pending}>
        Open SomVerba to sign in ↗
      </button>

      <div className="divider">or paste a code</div>

      <div className="paste">
        <label htmlFor="paste-code">Connection code</label>
        <input
          id="paste-code"
          type="text"
          placeholder="Paste the code from your web tab"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submitPaste()
          }}
        />
        <button
          type="button"
          className="button secondary wide"
          onClick={submitPaste}
          disabled={pending || pasted.trim().length === 0}>
          Connect with code
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </main>
  )
}

const TONE_OPTIONS = [
  "Professional",
  "Casual",
  "Academic",
  "Friendly",
  "Confident",
  "Concise"
] as const

// ─── Home view ─────────────────────────────────────────────
function HomeView({ user, token }: { user: ExtensionUser; token: string }) {
  const [selectedText, setSelectedText] = useState("")
  const [query, setQuery] = useState("")
  const [processing, setProcessing] = useState<Action | "Ask" | null>(null)
  const [result, setResult] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [showTonePicker, setShowTonePicker] = useState(false)

  useEffect(() => {
    const readSelection = async () => {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
        const tabId = tabs[0]?.id
        if (!tabId) return
        const response = await chrome.scripting.executeScript({
          target: { tabId },
          func: () => window.getSelection()?.toString() ?? ""
        })
        setSelectedText(response[0]?.result?.trim() ?? "")
      } catch {
        setSelectedText("")
      }
    }
    void readSelection()
  }, [])

  const runAction = async (action: Action | "Ask", hintOverride?: string) => {
    setError(null)
    setResult("")

    if (!selectedText || selectedText.trim().length === 0) {
      setError("Select text on the page first, then pick an action.")
      return
    }
    if (action === "Ask" && query.trim().length === 0) {
      setError("Type what you want SomVerba to do with the selection.")
      return
    }

    setProcessing(action)
    setShowTonePicker(false)
    try {
      const intent = action === "Ask" ? "ask" : actionIntents[action]
      const hint = action === "Ask" ? query.trim() : hintOverride
      const res = await runRewrite({
        token,
        text: selectedText,
        intent,
        hint
      })
      setResult(res.text)
    } catch (err) {
      const raw = err instanceof Error ? err.message : "Unknown error."
      const lower = raw.toLowerCase()
      if (
        lower.includes("monthly quota") ||
        lower.includes("quota reached") ||
        lower.includes("upgrade to use")
      ) {
        setError(
          "You've reached your monthly AI limit on the current plan. Upgrade or wait until the 1st."
        )
      } else if (
        lower.includes("isn't on your") ||
        lower.includes("doesn't include")
      ) {
        setError(
          "This action isn't included in your current plan. Upgrade to unlock it."
        )
      } else if (lower.includes("plan allows up to")) {
        setError(raw)
      } else if (lower.includes("rate limit")) {
        setError("You've hit the AI rate limit. Try again in a few minutes.")
      } else if (
        lower.includes("not authenticated") ||
        lower.includes("token")
      ) {
        setError("Your extension session has expired. Reconnect from Settings.")
      } else if (
        lower.includes("api_key is not set") ||
        lower.includes("api key is not set")
      ) {
        setError(
          "The AI backend is missing its API key. Ask an admin to configure the backend provider key."
        )
      } else {
        setError(`AI action failed: ${raw.slice(0, 200)}`)
      }
      // eslint-disable-next-line no-console
      console.error("ai action error:", err)
    } finally {
      setProcessing(null)
    }
  }

  const firstName = useMemo(() => user.name?.split(" ")[0] ?? "there", [user])
  const timeGreeting = useMemo(() => {
    const h = new Date().getHours()
    if (h < 5) return "Good night"
    if (h < 12) return "Good morning"
    if (h < 18) return "Good afternoon"
    return "Good evening"
  }, [])

  return (
    <main className="main">
      <section className="greeting">
        <p className="eyebrow">
          {timeGreeting}, {firstName}
        </p>
        <h1>
          Ready to sharpen
          <br />
          your writing?
        </h1>
      </section>

      {selectedText ? (
        <section className="card">
          <div className="section-heading">
            <span className="dot" style={{ background: "var(--primary)" }} />
            Selected text detected
          </div>
          <p className="selection">
            &ldquo;{selectedText.slice(0, 130)}
            {selectedText.length > 130 ? "…" : ""}&rdquo;
          </p>
        </section>
      ) : (
        <section className="card empty-selection">
          <span className="icon-tile">✦</span>
          <div>
            <strong>Select text anywhere to start</strong>
            <p>SomVerba will understand the context automatically.</p>
          </div>
        </section>
      )}

      <section className="card accent">
        <div className="section-heading">
          <span className="icon-tile small">✦</span>
          Ask SomVerba
        </div>
        <div className="ask-row">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              selectedText
                ? "What would you like to do?"
                : "Select text first, then type an instruction"
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && query.trim() && selectedText)
                runAction("Ask")
            }}
          />
          <button
            type="button"
            className="send"
            aria-label="Send prompt"
            disabled={
              !query.trim() || !selectedText || processing !== null
            }
            onClick={() =>
              query.trim() && selectedText && runAction("Ask")
            }>
            ↑
          </button>
        </div>
        <div className="suggestions">
          {askSuggestions.map((s) => (
            <button key={s} type="button" onClick={() => setQuery(s)}>
              {s}
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="section-title">Quick actions</div>
        <div className="actions-grid">
          {quickActions.map((action) => (
            <button
              key={action}
              type="button"
              className="action-button"
              onClick={() => {
                if (action === "Change Tone") {
                  setShowTonePicker((v) => !v)
                } else {
                  void runAction(action)
                }
              }}
              disabled={!selectedText || processing !== null}>
              <span className="glyph">{actionGlyphs[action]}</span>
              {action}
            </button>
          ))}
        </div>
        {showTonePicker && (
          <div className="suggestions" style={{ marginTop: 8 }}>
            {TONE_OPTIONS.map((tone) => (
              <button
                key={tone}
                type="button"
                disabled={!selectedText || processing !== null}
                onClick={() => void runAction("Change Tone", tone.toLowerCase())}>
                {tone}
              </button>
            ))}
          </div>
        )}
      </section>

      {error && (
        <section
          className="card"
          style={{
            borderColor: "#fecaca",
            background: "rgba(239, 68, 68, 0.08)"
          }}>
          <div
            className="section-heading"
            style={{ color: "#b91c1c" }}>
            <span>⚠</span> Something went wrong
          </div>
          <p
            className="muted"
            style={{ marginTop: 8, color: "#7f1d1d" }}>
            {error}
          </p>
        </section>
      )}

      {processing && (
        <section className="card processing">
          <span className="loader" />
          <div>
            <strong>
              {processing === "Ask"
                ? "Thinking about your request"
                : `Applying ${processing.toLowerCase()}`}
            </strong>
            <p className="muted">Understanding your writing.</p>
          </div>
        </section>
      )}

      {result && !processing && (
        <section className="card success">
          <div className="section-heading">
            <span className="icon-tile small">✓</span>
            Suggested rewrite
          </div>
          <p className="muted" style={{ marginTop: 8 }}>
            {result}
          </p>
          <div className="result-actions">
            <button
              className="button primary"
              type="button"
              onClick={() => void replaceSelectionInActiveTab(result)}>
              Replace
            </button>
            <button
              className="button secondary"
              type="button"
              onClick={() => navigator.clipboard?.writeText(result)}>
              Copy
            </button>
            <button
              className="button secondary"
              type="button"
              onClick={() => setResult("")}>
              Dismiss
            </button>
          </div>
        </section>
      )}

      <button
        className="workspace-button"
        type="button"
        onClick={() => chrome.tabs.create({ url: WEB_URL + "/dashboard" })}>
        Open SomVerba workspace <span>↗</span>
      </button>
    </main>
  )
}

// ─── Chat view ─────────────────────────────────────────────
// Continues the user's latest AI Assistant conversation (shared with
// the web app); "New chat" starts a fresh one.
function ChatView({ token }: { token: string }) {
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [partial, setPartial] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [error, setError] = useState<string | null>(null)

  const open = useCallback(
    async (fresh: boolean) => {
      setError(null)
      try {
        const chat = await openChat(token, fresh)
        // Dead token: clearing it drops the popup back to the connect gate.
        if (chat === null) return void clearStoredToken()
        setConversationId(chat.conversationId)
        setMessages(chat.messages)
      } catch {
        setError("Couldn't load your chat. Check your connection.")
      }
    },
    [token]
  )
  useEffect(() => void open(false), [open])

  const send = async () => {
    const message = draft.trim()
    if (!message || !conversationId || partial !== null) return
    setDraft("")
    setError(null)
    setMessages((m) => [...m, { role: "user", content: message }])
    setPartial("")
    try {
      const reply = await streamChat({
        token,
        conversationId,
        message,
        onText: setPartial
      })
      setMessages((m) => [...m, { role: "assistant", content: reply }])
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI chat failed.")
    } finally {
      setPartial(null)
    }
  }

  return (
    <main className="main">
      <section className="greeting">
        <p className="eyebrow">AI Assistant</p>
        <h1>Ask anything.</h1>
      </section>

      <section className="chat-log">
        {messages.length === 0 && partial === null && (
          <p className="muted">
            {conversationId
              ? "Ask about your writing, sources, or ideas."
              : "Loading your chat…"}
          </p>
        )}
        {messages.map((m, i) => (
          <p key={i} className={`chat-bubble ${m.role}`}>
            {m.content}
          </p>
        ))}
        {partial !== null && (
          <p className="chat-bubble assistant">
            {partial || <span className="loader" />}
          </p>
        )}
      </section>

      {error && (
        <p className="muted" style={{ color: "#b91c1c" }}>
          ⚠ {error}
        </p>
      )}

      <div className="ask-row">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message SomVerba"
          onKeyDown={(e) => {
            if (e.key === "Enter") void send()
          }}
        />
        <button
          type="button"
          className="send"
          aria-label="Send message"
          disabled={!draft.trim() || !conversationId || partial !== null}
          onClick={() => void send()}>
          ↑
        </button>
      </div>
      <button
        className="text-button"
        type="button"
        disabled={partial !== null}
        onClick={() => void open(true)}>
        New chat
      </button>
    </main>
  )
}

// ─── Research view ─────────────────────────────────────────
function ResearchView() {
  const [query, setQuery] = useState("")
  const searchOnWeb = () => {
    const trimmed = query.trim()
    const url = trimmed
      ? `${WEB_URL}/dashboard/research?q=${encodeURIComponent(trimmed)}`
      : `${WEB_URL}/dashboard/research`
    chrome.tabs.create({ url })
  }
  return (
    <main className="main">
      <section className="greeting">
        <p className="eyebrow">Research</p>
        <h1>
          Sources for your
          <br />
          next idea.
        </h1>
      </section>

      <section className="card">
        <div className="section-title">Search academic papers</div>
        <p
          className="muted"
          style={{ margin: "6px 0 10px", fontSize: 11, lineHeight: 1.5 }}>
          Runs through Crossref, OpenAlex, arXiv, and Semantic Scholar in
          your workspace — opens in a new tab so you can save + cite.
        </p>
        <input
          type="search"
          placeholder="e.g. large language models 2024"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") searchOnWeb()
          }}
          style={{
            width: "100%",
            boxSizing: "border-box",
            padding: "10px 12px",
            borderRadius: 10,
            border: "1px solid var(--line)",
            background: "var(--surface)",
            color: "var(--ink-strong)",
            fontSize: 13,
            outline: "none"
          }}
        />
        <button
          className="button primary wide"
          type="button"
          style={{ marginTop: 10 }}
          onClick={searchOnWeb}>
          Search on the web <span>↗</span>
        </button>
      </section>

      <section className="card accent">
        <div className="section-heading">
          <span className="icon-tile small">✦</span>
          What you can do
        </div>
        <ul
          style={{
            margin: "10px 0 0 18px",
            padding: 0,
            color: "var(--ink-soft)",
            fontSize: 12,
            lineHeight: 1.7
          }}>
          <li>Search papers by keyword, DOI, or author</li>
          <li>Save verified sources into a workspace collection</li>
          <li>Insert APA / MLA / IEEE / Chicago citations</li>
          <li>Rewrite selected text on any page with Alt+Shift+S</li>
        </ul>
      </section>
    </main>
  )
}

// ─── In-page assistant card (settings tab) ─────────────────
function InPageAssistantCard() {
  const [activation, setActivation] = useState<ActivationMode>("auto")
  const [activeHost, setActiveHost] = useState<string | null>(null)
  const [activeProtocol, setActiveProtocol] = useState<string | null>(null)
  const [hostEnabled, setHostEnabled] = useState(true)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    void chrome.tabs
      .query({ active: true, currentWindow: true })
      .then((tabs) => {
        const url = tabs[0]?.url ?? ""
        try {
          const parsed = url ? new URL(url) : null
          setActiveHost(parsed?.hostname ?? null)
          setActiveProtocol(parsed?.protocol ?? null)
        } catch {
          setActiveHost(null)
          setActiveProtocol(null)
        }
      })
    void getSitePrefs().then((prefs) => {
      setActivation(prefs.activation)
      if (activeHost) {
        const base = baseHost(activeHost)
        setHostEnabled(
          !prefs.disabledHosts.includes(activeHost) &&
            !prefs.disabledHosts.includes(base),
        )
      }
      setLoaded(true)
    })
    // We intentionally re-run once activeHost resolves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeHost])

  const isBrowserPage =
    activeProtocol !== null &&
    activeProtocol !== "http:" &&
    activeProtocol !== "https:"

  const toggleActivation = async (next: ActivationMode) => {
    setActivation(next)
    const prefs = await getSitePrefs()
    await saveSitePrefs({ ...prefs, activation: next })
  }

  const toggleHost = async () => {
    if (!activeHost) return
    const nextEnabled = !hostEnabled
    setHostEnabled(nextEnabled)
    const prefs = await getSitePrefs()
    const set = new Set(prefs.disabledHosts)
    const base = baseHost(activeHost)
    if (nextEnabled) {
      set.delete(activeHost)
      set.delete(base)
    } else {
      // Disable the base domain — covers every subdomain in one go.
      set.add(base)
    }
    await saveSitePrefs({ ...prefs, disabledHosts: Array.from(set) })
  }

  return (
    <section className="card">
      <div className="section-title">In-page assistant</div>
      <p
        className="muted"
        style={{ margin: "6px 0 12px", fontSize: 11, lineHeight: 1.5 }}>
        The floating toolbar that appears next to your selection on any
        editable field. Alt+Shift+S opens it manually.
      </p>

      {isBrowserPage && (
        <p
          className="muted"
          style={{
            margin: "6px 0 12px",
            padding: "8px 10px",
            fontSize: 11,
            lineHeight: 1.5,
            border: "1px dashed var(--line)",
            borderRadius: 8,
            background: "var(--surface)"
          }}>
          SomVerba doesn&apos;t run on browser pages (
          <code style={{ fontFamily: "monospace" }}>{activeProtocol}</code>).
          Open the assistant on a normal website.
        </p>
      )}

      {activeHost && !isBrowserPage && (
        <div
          className="context-line"
          style={{ paddingTop: 0, paddingBottom: 8 }}>
          <span style={{ maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {activeHost}
          </span>
          <button
            type="button"
            onClick={toggleHost}
            disabled={!loaded}
            className="text-button"
            style={{
              color: hostEnabled ? "var(--primary)" : "var(--ink-soft)"
            }}>
            {hostEnabled ? "Enabled" : "Disabled"}
          </button>
        </div>
      )}

      <div className="context-line">
        <span>Show automatically</span>
        <button
          type="button"
          onClick={() =>
            toggleActivation(activation === "auto" ? "shortcut" : "auto")
          }
          className="text-button"
          style={{
            color: activation === "auto" ? "var(--primary)" : "var(--ink-soft)"
          }}>
          {activation === "auto" ? "On selection" : "Shortcut only"}
        </button>
      </div>
    </section>
  )
}

// ─── Settings view ─────────────────────────────────────────
function SettingsView({
  user,
  onDisconnect
}: {
  user: ExtensionUser
  onDisconnect: () => Promise<void>
}) {
  const [signingOut, setSigningOut] = useState(false)
  const displayName = user.name ?? user.email ?? "Signed in"

  const handleDisconnect = async () => {
    setSigningOut(true)
    try {
      await onDisconnect()
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <main className="main">
      <section className="greeting">
        <p className="eyebrow">Settings</p>
        <h1>
          Manage your
          <br />
          SomVerba account.
        </h1>
      </section>

      <section className="card">
        <div className="section-title">Signed in as</div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 8 }}>
          <span
            style={{
              display: "grid",
              width: 40,
              height: 40,
              placeItems: "center",
              borderRadius: 10,
              background: "var(--primary)",
              color: "white",
              fontWeight: 800,
              fontSize: 15
            }}>
            {(displayName[0] ?? "S").toUpperCase()}
          </span>
          <div style={{ minWidth: 0 }}>
            <strong style={{ display: "block", color: "var(--ink-strong)", fontSize: 13 }}>
              {user.name ?? "Your account"}
            </strong>
            <p
              className="muted"
              style={{
                margin: "2px 0 0",
                fontSize: 11,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap"
              }}>
              {user.email ?? "No email on file"}
            </p>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-title">Plan</div>
        <div className="metric" style={{ marginTop: 10 }}>
          <span>Current plan</span>
          <strong>SomVerba Free</strong>
        </div>
        <div className="metric">
          <span>AI usage this month</span>
          <strong>1,240 / 2,000</strong>
        </div>
        <div className="progress" style={{ marginTop: 10 }}>
          <span style={{ width: "62%" }} />
        </div>
        <button
          className="button secondary wide"
          type="button"
          style={{ marginTop: 12 }}
          onClick={() => chrome.tabs.create({ url: WEB_URL + "/#pricing" })}>
          Manage plan ↗
        </button>
      </section>

      <InPageAssistantCard />

      <section className="card">
        <div className="section-title">Preferences</div>
        <div className="context-line" style={{ marginTop: 10 }}>
          <span>Language</span>
          <strong>English</strong>
        </div>
        <div className="context-line">
          <span>Theme</span>
          <strong>System</strong>
        </div>
        <button
          className="text-button"
          type="button"
          style={{ marginTop: 12 }}
          onClick={() => chrome.tabs.create({ url: WEB_URL + "/dashboard" })}>
          Open web workspace →
        </button>
      </section>

      <button
        className="button secondary wide"
        type="button"
        onClick={handleDisconnect}
        disabled={signingOut}>
        {signingOut ? "Disconnecting…" : "Disconnect this extension"}
      </button>
    </main>
  )
}

// ─── Root ──────────────────────────────────────────────────
function Popup() {
  const [token, setToken] = useState<string | null | undefined>(undefined)
  const [user, setUser] = useState<ExtensionUser | null | undefined>(undefined)
  const [tab, setTab] = useState<Tab>("home")

  useEffect(() => {
    void getStoredToken().then((t) => setToken(t))
    return watchStoredToken((t) => setToken(t))
  }, [])

  useEffect(() => {
    if (token === undefined) return
    if (token === null) {
      setUser(null)
      return
    }
    let cancelled = false
    void fetchUserForToken(token).then((u) => {
      if (cancelled) return
      setUser(u)
      if (u === null) {
        void clearStoredToken()
      }
    })
    return () => {
      cancelled = true
    }
  }, [token])

  const disconnect = useCallback(async () => {
    if (token) {
      try {
        await revokeExtensionToken(token)
      } catch {
        /* ignore network errors during revoke */
      }
    }
    await clearStoredToken()
    setTab("home")
  }, [token])

  const loading = token === undefined || (token !== null && user === undefined)

  const renderBody = () => {
    if (loading) {
      return (
        <main className="main">
          <div className="card processing">
            <span className="loader" />
            <div>
              <strong>Loading your workspace</strong>
              <p className="muted">Reading your connection.</p>
            </div>
          </div>
        </main>
      )
    }
    if (!user || !token) {
      return <ConnectGate onConnected={() => {}} />
    }
    if (tab === "chat") return <ChatView token={token} />
    if (tab === "research") return <ResearchView />
    if (tab === "settings")
      return <SettingsView user={user} onDisconnect={disconnect} />
    return <HomeView user={user} token={token} />
  }

  return (
    <div className="shell">
      <Header
        online={!!user}
        onHome={() => setTab("home")}
        onSettings={() => setTab("settings")}
      />
      {renderBody()}
      {/* Only show tab navigation when the user is signed in. The connect
          gate has no other views to switch between. */}
      {user && <Footer active={tab} onNavigate={setTab} />}
    </div>
  )
}

export default Popup
