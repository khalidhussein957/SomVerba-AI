import { Node, mergeAttributes } from "@tiptap/core";
import katex from "katex";

/**
 * LaTeX / KaTeX equations. Two nodes:
 *
 *   MathInline  — inline atom (like a mark) that carries a LaTeX
 *                 source string in an `expr` attribute and renders
 *                 via katex.renderToString(). Selectable so users
 *                 can delete the whole formula with one keystroke.
 *   MathBlock   — block-level equation, centered on its own line.
 *
 * Users type the source into a small prompt on insert; a follow-up
 * batch can add an inline editor via a NodeView. For now the source
 * lives in the attribute and the rendered HTML is regenerated on
 * every `renderHTML`, keeping the extension SSR-safe.
 *
 * Commands (usable from the ribbon):
 *   editor.commands.insertMathInline({ expr: "E = mc^2" })
 *   editor.commands.insertMathBlock({ expr: "..." })
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    math: {
      insertMathInline: (opts: { expr: string }) => ReturnType;
      insertMathBlock: (opts: { expr: string }) => ReturnType;
    };
  }
}

function renderKatex(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr, {
      displayMode,
      throwOnError: false,
      // errorColor keeps a broken formula readable — KaTeX highlights
      // the offending token in the color instead of substituting a
      // silent placeholder.
      errorColor: "#c04141",
      output: "html",
    });
  } catch {
    // Any thrown error bubbles up as a plain-text fallback so the
    // ProseMirror doc round-trips deterministically even when
    // KaTeX rejects the input outright.
    return `<span class="somverba-math-error">${escapeText(expr)}</span>`;
  }
}

function escapeText(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export const MathInline = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      expr: {
        default: "",
        // Prefer the data-expr attribute (round-tripped by
        // renderHTML), but fall back to the element's text so a
        // hand-written span/div with just LaTeX inside still gets
        // recognised as math.
        parseHTML: (el: HTMLElement) =>
          el.getAttribute("data-expr") || el.textContent || "",
        renderHTML: (attrs: { expr: string }) => ({
          "data-expr": attrs.expr,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-math='inline']" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const expr = String(node.attrs.expr ?? "");
    // Serialize the SOURCE only. ProseMirror's toDOM/renderHTML
    // contract expects DOM output or a nested spec — passing a raw
    // KaTeX HTML string here gets text-escaped, which breaks
    // `editor.getHTML()`, HTML/Markdown export, and the historical
    // version preview (`generateHTML(json, EDITOR_EXTENSIONS)`).
    // Consumers that want rendered math re-run KaTeX from the
    // `data-expr` attribute at display time; the NodeView takes
    // care of the live editor.
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-math": "inline",
        class: "somverba-math somverba-math--inline",
      }),
      expr,
    ];
  },

  addNodeView() {
    return ({ node, getPos }) => {
      const dom = document.createElement("span");
      dom.setAttribute("data-math", "inline");
      dom.className = "somverba-math somverba-math--inline";
      dom.setAttribute("data-expr", String(node.attrs.expr ?? ""));
      dom.innerHTML = renderKatex(String(node.attrs.expr ?? ""), false);
      dom.title = String(node.attrs.expr ?? "");
      // Click opens the shared edit popover (DocumentEditor renders
      // the surface — the extension just fires an event so it stays
      // decoupled from any specific UI framework component).
      dom.onclick = (ev) => {
        ev.preventDefault();
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos == null) return;
        dom.closest(".ProseMirror")?.dispatchEvent(
          new CustomEvent("somverba:edit-math", {
            bubbles: true,
            detail: {
              pos,
              expr: String(dom.getAttribute("data-expr") ?? ""),
              block: false,
            },
          }),
        );
      };
      return {
        dom,
        update(updated) {
          if (updated.type.name !== "mathInline") return false;
          dom.setAttribute("data-expr", String(updated.attrs.expr ?? ""));
          dom.innerHTML = renderKatex(String(updated.attrs.expr ?? ""), false);
          dom.title = String(updated.attrs.expr ?? "");
          return true;
        },
      };
    };
  },

  addCommands() {
    return {
      insertMathInline:
        ({ expr }) =>
        ({ chain }) => {
          // Reject empty / whitespace-only expressions so a
          // programmatic caller can't leave an invisible atom node
          // in the doc that the user then can't select.
          const cleaned = expr?.trim();
          if (!cleaned) return false;
          return chain()
            .focus()
            .insertContent({ type: "mathInline", attrs: { expr: cleaned } })
            .run();
        },
      insertMathBlock:
        ({ expr }) =>
        ({ chain }) => {
          const cleaned = expr?.trim();
          if (!cleaned) return false;
          return chain()
            .focus()
            .insertContent({ type: "mathBlock", attrs: { expr: cleaned } })
            .run();
        },
    };
  },
});

export const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      expr: {
        default: "",
        // Prefer the data-expr attribute (round-tripped by
        // renderHTML), but fall back to the element's text so a
        // hand-written span/div with just LaTeX inside still gets
        // recognised as math.
        parseHTML: (el: HTMLElement) =>
          el.getAttribute("data-expr") || el.textContent || "",
        renderHTML: (attrs: { expr: string }) => ({
          "data-expr": attrs.expr,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-math='block']" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const expr = String(node.attrs.expr ?? "");
    // Same rationale as MathInline — emit the LaTeX source so
    // serialization surfaces (export, historical preview) round-trip
    // cleanly. The NodeView renders live math via KaTeX.
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-math": "block",
        class: "somverba-math somverba-math--block",
      }),
      expr,
    ];
  },

  addNodeView() {
    return ({ node, getPos }) => {
      const dom = document.createElement("div");
      dom.setAttribute("data-math", "block");
      dom.className = "somverba-math somverba-math--block";
      dom.setAttribute("data-expr", String(node.attrs.expr ?? ""));
      dom.innerHTML = renderKatex(String(node.attrs.expr ?? ""), true);
      dom.title = String(node.attrs.expr ?? "");
      dom.onclick = (ev) => {
        ev.preventDefault();
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos == null) return;
        dom.closest(".ProseMirror")?.dispatchEvent(
          new CustomEvent("somverba:edit-math", {
            bubbles: true,
            detail: {
              pos,
              expr: String(dom.getAttribute("data-expr") ?? ""),
              block: true,
            },
          }),
        );
      };
      return {
        dom,
        update(updated) {
          if (updated.type.name !== "mathBlock") return false;
          dom.setAttribute("data-expr", String(updated.attrs.expr ?? ""));
          dom.innerHTML = renderKatex(String(updated.attrs.expr ?? ""), true);
          dom.title = String(updated.attrs.expr ?? "");
          return true;
        },
      };
    };
  },
});
