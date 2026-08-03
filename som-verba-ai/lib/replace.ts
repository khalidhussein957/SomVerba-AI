import type { EditableTarget } from "./selection"

/**
 * Replace the currently-selected text inside an editable target with
 * `next`, restoring the selection to span the replaced text so the
 * caret lands somewhere sensible.
 *
 * `<input>` and `<textarea>` use the native `setRangeText` API which
 * dispatches the correct `input`/`change` events downstream frameworks
 * (React controlled inputs, Vue v-model) listen for.
 *
 * Contenteditable uses `execCommand("insertText", …)` first because
 * it preserves the undo stack in most rich editors (Gmail, Google
 * Docs, Notion). We fall back to a Range-based replacement when
 * `execCommand` is unavailable / blocked.
 */
export function replaceSelection(
  target: EditableTarget,
  next: string,
): boolean {
  try {
    if (target.kind === "input" || target.kind === "textarea") {
      const el = target.el
      const start = el.selectionStart ?? 0
      const end = el.selectionEnd ?? 0
      // setRangeText preserves the input's undo stack + dispatches
      // an `input` event when we set the fourth arg to "select".
      el.setRangeText(next, start, end, "select")
      el.dispatchEvent(new Event("input", { bubbles: true }))
      el.dispatchEvent(new Event("change", { bubbles: true }))
      el.focus()
      return true
    }
    // Contenteditable — prefer execCommand for undo-stack fidelity.
    target.el.focus()
    let inserted = false
    try {
      // execCommand("insertText") returns true on success.
      inserted = document.execCommand("insertText", false, next)
    } catch {
      inserted = false
    }
    if (inserted) return true
    // Fallback: Range-based replacement.
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return false
    const range = sel.getRangeAt(0)
    range.deleteContents()
    range.insertNode(document.createTextNode(next))
    // Collapse to end so the caret sits after the inserted text.
    range.collapse(false)
    sel.removeAllRanges()
    sel.addRange(range)
    return true
  } catch {
    return false
  }
}
