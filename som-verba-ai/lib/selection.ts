/**
 * Universal selection helpers. Works across `<input>`, `<textarea>`,
 * and any contenteditable surface (which covers Gmail's compose,
 * Google Docs' body, Notion blocks, and rich editors in general).
 *
 * The floater content script uses these to decide whether the user
 * has a workable selection worth AI-actioning, and to determine
 * where to anchor the floating action bar.
 */

export type EditableTarget =
  | { kind: "input" | "textarea"; el: HTMLInputElement | HTMLTextAreaElement }
  | { kind: "contenteditable"; el: HTMLElement }

export type ActiveSelection = {
  target: EditableTarget
  text: string
  /** Rect (viewport coords) around the selection — anchors the floater. */
  rect: DOMRect
}

/**
 * Return the currently-focused element if it's editable, otherwise
 * fall back to the DOM Selection's focus node. This handles the
 * case where the user selects text in a normal <textarea> but then
 * the floating action bar takes focus.
 */
export function findEditableTarget(): EditableTarget | null {
  const active = document.activeElement
  if (active instanceof HTMLTextAreaElement) {
    return { kind: "textarea", el: active }
  }
  if (
    active instanceof HTMLInputElement &&
    isTextualInput(active.type)
  ) {
    return { kind: "input", el: active }
  }
  if (active instanceof HTMLElement && isContenteditable(active)) {
    return { kind: "contenteditable", el: active }
  }
  // Fallback: use the DOM Selection anchor to find the nearest
  // contenteditable ancestor.
  const sel = window.getSelection()
  if (sel && sel.anchorNode) {
    const el =
      sel.anchorNode.nodeType === Node.ELEMENT_NODE
        ? (sel.anchorNode as HTMLElement)
        : sel.anchorNode.parentElement
    const editable = el?.closest("[contenteditable=true],[contenteditable='']")
    if (editable instanceof HTMLElement) {
      return { kind: "contenteditable", el: editable }
    }
  }
  return null
}

function isTextualInput(type: string): boolean {
  const t = type.toLowerCase()
  return [
    "",
    "text",
    "search",
    "url",
    "email",
    "tel",
    "password",
  ].includes(t)
}

function isContenteditable(el: HTMLElement): boolean {
  return (
    el.isContentEditable ||
    el.getAttribute("contenteditable") === "true" ||
    el.getAttribute("contenteditable") === ""
  )
}

/**
 * Read the current selection from an editable target. Returns null
 * when the selection is collapsed or the target has no selection.
 */
export function readSelection(
  target: EditableTarget,
): ActiveSelection | null {
  if (target.kind === "input" || target.kind === "textarea") {
    const el = target.el
    const start = el.selectionStart ?? 0
    const end = el.selectionEnd ?? 0
    if (start === end) return null
    const text = el.value.slice(start, end)
    if (!text.trim()) return null
    // Estimate a rect: browsers don't give us one for input/textarea
    // selections directly, so anchor to the element's bounding box.
    const rect = el.getBoundingClientRect()
    return { target, text, rect }
  }
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const text = sel.toString()
  if (!text.trim()) return null
  const range = sel.getRangeAt(0)
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  return { target, text, rect }
}

/**
 * Try to read a workable selection. Combines `findEditableTarget` +
 * `readSelection`.
 */
export function getActiveSelection(): ActiveSelection | null {
  const target = findEditableTarget()
  if (!target) return null
  return readSelection(target)
}
