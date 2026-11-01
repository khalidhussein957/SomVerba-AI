import { Extension, Node, mergeAttributes } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * Footnotes / endnotes. Two coupled nodes:
 *
 *   Footnote      — inline atom placed in the body. Carries the
 *                   footnote's ID + auto-numbered index (rendered as
 *                   a superscript reference like "¹").
 *   FootnoteList  — block-level ordered list rendered at the bottom
 *                   of the document. Each `<li>` holds one footnote's
 *                   body text and matches a `Footnote` by ID.
 *
 * We keep numbering derived at render time (via a NodeView that walks
 * the doc) rather than persisting an index — inserting a new
 * footnote in the middle would otherwise renumber everything and
 * corrupt the doc. Persisted state is only the ID (nanoid-like
 * random string) + the note body.
 *
 * Commands:
 *   editor.commands.insertFootnote({ note: "..." })
 *     — inserts a Footnote at the cursor and appends a matching
 *       FootnoteItem inside the trailing FootnoteList (creating the
 *       list if needed).
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    footnotes: {
      insertFootnote: (opts: { note: string }) => ReturnType;
    };
  }
}

function newId(): string {
  // Compact random id — 8 hex chars is plenty for per-document uniqueness.
  return Math.random().toString(36).slice(2, 10);
}

export const Footnote = Node.create({
  name: "footnote",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      refId: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-ref-id") ?? "",
        renderHTML: (attrs: { refId: string }) => ({
          "data-ref-id": attrs.refId,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "sup[data-footnote]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    // Numbering is computed at render time by the NodeView; the
    // serialized fallback just puts the ID as text so cross-references
    // stay resolvable.
    return [
      "sup",
      mergeAttributes(HTMLAttributes, {
        "data-footnote": "true",
        class: "somverba-footnote-ref",
      }),
      String(node.attrs.refId ?? ""),
    ];
  },

  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement("sup");
      dom.setAttribute("data-footnote", "true");
      dom.className = "somverba-footnote-ref";
      const refId = String(node.attrs.refId ?? "");
      dom.setAttribute("data-ref-id", refId);

      const update = () => {
        // Walk the doc, count preceding footnote nodes with the same
        // refId ordering to derive the display index. Two footnotes
        // sharing an id (rare) both show the same number.
        const doc = editor.state.doc;
        const seen: string[] = [];
        doc.descendants((n) => {
          if (n.type.name === "footnote") {
            const id = String(n.attrs.refId ?? "");
            if (!seen.includes(id)) seen.push(id);
          }
          return true;
        });
        const idx = seen.indexOf(refId);
        const label = idx >= 0 ? String(idx + 1) : "?";
        dom.textContent = label;
        dom.title = `Footnote ${label} (${refId})`;
        // Click = open the shared editor popover in DocumentEditor.
        // Shift+click = old behaviour (scroll to the matching item)
        // so power users can still jump without opening the editor.
        dom.onclick = (ev) => {
          if (ev.shiftKey) {
            const listItemId = `footnote-item-${refId}`;
            const owner = dom.closest(".ProseMirror");
            const target =
              owner?.querySelector<HTMLElement>(
                `#${CSS.escape(listItemId)}`,
              ) ?? null;
            if (target)
              target.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
          }
          // Find the matching FootnoteItem's body text so the
          // popover can seed its textarea with the current value.
          let body = "";
          editor.state.doc.descendants((n) => {
            if (
              n.type.name === "footnoteItem" &&
              String(n.attrs.refId ?? "") === refId
            ) {
              body = n.textContent;
              return false;
            }
            return true;
          });
          dom.closest(".ProseMirror")?.dispatchEvent(
            new CustomEvent("somverba:edit-footnote", {
              bubbles: true,
              detail: { refId, body },
            }),
          );
        };
      };
      update();

      return {
        dom,
        update(updated) {
          if (updated.type.name !== "footnote") return false;
          update();
          return true;
        },
      };
    };
  },
});

export const FootnoteItem = Node.create({
  name: "footnoteItem",
  content: "inline*",
  defining: true,

  addAttributes() {
    return {
      refId: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-ref-id") ?? "",
        renderHTML: (attrs: { refId: string }) => ({
          "data-ref-id": attrs.refId,
          id: attrs.refId ? `footnote-item-${attrs.refId}` : undefined,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "li[data-footnote-item]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "li",
      mergeAttributes(HTMLAttributes, {
        "data-footnote-item": "true",
        class: "somverba-footnote-item",
      }),
      0,
    ];
  },
});

export const FootnoteList = Node.create({
  name: "footnoteList",
  group: "block",
  content: "footnoteItem+",
  defining: true,

  parseHTML() {
    return [{ tag: "ol[data-footnote-list]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "ol",
      mergeAttributes(HTMLAttributes, {
        "data-footnote-list": "true",
        class: "somverba-footnote-list",
      }),
      0,
    ];
  },
});

/**
 * Commands-only extension that exposes `insertFootnote`. Must be an
 * Extension (NOT a Node) — declaring it as `Node.create` with no
 * schema would register a schema-less node type and corrupt schema
 * builds when the editor initialises.
 */
const footnoteReflowPluginKey = new PluginKey("footnoteReflow");

export const FootnoteCommands = Extension.create({
  name: "footnoteCommands",

  /**
   * Reflow the trailing FootnoteList so its items appear in the
   * same order as their references in the body. Runs as an
   * appendTransaction — piggybacks on any doc-changing transaction
   * so users get "reordering follows reading order" for free.
   *
   * Idempotent: if the list already matches body order (or the doc
   * has no footnotes), we skip dispatching a transaction.
   */
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: footnoteReflowPluginKey,
        appendTransaction: (trs, _oldState, newState) => {
          // Skip if none of the transactions touched the doc — this
          // fires on every selection change otherwise.
          if (!trs.some((t) => t.docChanged)) return null;

          const doc = newState.doc;
          const last = doc.lastChild;
          // Early exit when there's no trailing FootnoteList at all
          // OR the list exists but is empty (nothing to reorder yet).
          // Most keystrokes hit this branch, so we avoid the full-doc
          // `descendants` walk that follows.
          if (
            !last ||
            last.type.name !== "footnoteList" ||
            last.childCount === 0
          ) {
            return null;
          }

          // Re-entry note: this appendTransaction dispatches a new
          // doc-changing transaction when it reorders items, which
          // re-fires the plugin on the resulting state. The
          // idempotency check below (`targetOrder.every(...)`)
          // returns null on that second pass because targetOrder
          // now equals currentOrder — that's the loop guard. If a
          // future change breaks the invariant (e.g. non-stable
          // ordering), the plugin will loop forever, so keep the
          // check + the "no work needed" early return together.

          // Body order = refIds in appearance order (dedup keeps the
          // first occurrence). List order = current item order.
          const bodyOrder: string[] = [];
          const seen = new Set<string>();
          doc.descendants((node) => {
            if (node.type.name === "footnoteList") return false;
            if (node.type.name === "footnote") {
              const id = String(node.attrs.refId ?? "");
              if (id && !seen.has(id)) {
                seen.add(id);
                bodyOrder.push(id);
              }
            }
            return true;
          });

          const listItems: PMNode[] = [];
          last.forEach((child) => listItems.push(child));
          const currentOrder = listItems.map((n) =>
            String(n.attrs.refId ?? ""),
          );

          // Build a stable target order: refs cited in the body,
          // followed by any orphan items whose refs no longer exist
          // (so we don't silently delete their content).
          const byRefId = new Map<string, PMNode>();
          for (const item of listItems) {
            byRefId.set(String(item.attrs.refId ?? ""), item);
          }
          const orderedItems: PMNode[] = [];
          const usedIds = new Set<string>();
          for (const id of bodyOrder) {
            const item = byRefId.get(id);
            if (item) {
              orderedItems.push(item);
              usedIds.add(id);
            }
          }
          for (const item of listItems) {
            const id = String(item.attrs.refId ?? "");
            if (!usedIds.has(id)) orderedItems.push(item);
          }

          const targetOrder = orderedItems.map((n) =>
            String(n.attrs.refId ?? ""),
          );
          if (
            targetOrder.length === currentOrder.length &&
            targetOrder.every((id, i) => id === currentOrder[i])
          ) {
            return null;
          }

          const listType = newState.schema.nodes.footnoteList;
          const replacement = listType.create(null, orderedItems);
          const listPos = doc.content.size - last.nodeSize;
          const tr = newState.tr.replaceWith(
            listPos,
            listPos + last.nodeSize,
            replacement,
          );
          // Don't emit this as a user-visible history step.
          tr.setMeta("addToHistory", false);
          return tr;
        },
      }),
    ];
  },

  addCommands() {
    return {
      insertFootnote:
        ({ note }: { note: string }) =>
        ({ chain }) => {
          const refId = newId();
          // Every position calc runs INSIDE the .command() step
          // against `tr.doc`, not the pre-chain state — the earlier
          // insertContent shifts the doc, so anything captured
          // before the chain runs would point at stale offsets.
          return chain()
            .focus()
            .insertContent({
              type: "footnote",
              attrs: { refId },
            })
            .command(({ tr, dispatch, state }) => {
              if (!dispatch) return true;
              const doc = tr.doc;
              const lastChild = doc.lastChild;
              const listType = state.schema.nodes.footnoteList;
              const itemType = state.schema.nodes.footnoteItem;
              const itemContent = note
                ? state.schema.text(note)
                : null;
              const newItem = itemType.create({ refId }, itemContent);
              if (lastChild && lastChild.type.name === "footnoteList") {
                // Append into the existing list. `outerPos` is the
                // position BEFORE the list's opening token in the
                // current tr.doc; the list's inside-end is one
                // position before its closing token.
                const outerPos = doc.content.size - lastChild.nodeSize;
                const insertAt = outerPos + lastChild.nodeSize - 1;
                tr.insert(insertAt, newItem);
              } else {
                // No list yet — create one with the single item.
                const listNode = listType.create(null, newItem);
                tr.insert(doc.content.size, listNode);
              }
              dispatch(tr);
              return true;
            })
            .run();
        },
    };
  },
});
