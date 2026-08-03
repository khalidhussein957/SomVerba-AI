import { Node, mergeAttributes } from "@tiptap/core";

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
        // Scroll to matching list item on click.
        dom.onclick = () => {
          const listItemId = `footnote-item-${refId}`;
          const target = document.getElementById(listItemId);
          if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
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
 * Registration helper: attach `insertFootnote` on any host extension
 * so callers can `editor.commands.insertFootnote({ note: "..." })`.
 */
export const FootnoteCommands = Node.create({
  name: "footnoteCommands",
  // Purely a command holder — no schema of its own.
  addCommands() {
    return {
      insertFootnote:
        ({ note }) =>
        ({ editor, chain }) => {
          const refId = newId();
          // Locate an existing FootnoteList at the bottom of the doc
          // or append a fresh one so the item lands next to its
          // siblings (Word-style endnotes appear after body content).
          const doc = editor.state.doc;
          const lastChild = doc.lastChild;
          const hasList = lastChild?.type.name === "footnoteList";
          if (hasList) {
            const listPos = doc.content.size - (lastChild?.nodeSize ?? 0);
            return chain()
              .focus()
              .insertContent({
                type: "footnote",
                attrs: { refId },
              })
              .command(({ tr, dispatch }) => {
                if (!dispatch) return true;
                // Append a new footnoteItem inside the existing list.
                const listNode = doc.lastChild;
                if (!listNode || listNode.type.name !== "footnoteList") return false;
                const insertAt = listPos + listNode.nodeSize - 1;
                tr.insert(
                  insertAt,
                  editor.schema.nodes.footnoteItem.create(
                    { refId },
                    note ? editor.schema.text(note) : null,
                  ),
                );
                dispatch(tr);
                return true;
              })
              .run();
          }
          // No existing list — insert ref + create a fresh list at
          // end of doc containing the item.
          return chain()
            .focus()
            .insertContent({
              type: "footnote",
              attrs: { refId },
            })
            .command(({ tr, dispatch, state }) => {
              if (!dispatch) return true;
              const listNode = state.schema.nodes.footnoteList.create(
                null,
                state.schema.nodes.footnoteItem.create(
                  { refId },
                  note ? state.schema.text(note) : null,
                ),
              );
              tr.insert(tr.doc.content.size, listNode);
              dispatch(tr);
              return true;
            })
            .run();
        },
    };
  },
});
