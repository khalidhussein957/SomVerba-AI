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
        parseHTML: (el: HTMLElement) => el.getAttribute("data-expr") ?? "",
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
    // `[0, { innerHTML }]` isn't a Tiptap-native option; we emit the
    // rendered HTML by attaching it as a string child inside a span
    // via the `innerHTML` DOM output. ProseMirror's HTML serializer
    // treats this fragment as opaque.
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-math": "inline",
        class: "somverba-math somverba-math--inline",
      }),
      // Rendered KaTeX HTML — Tiptap's toDOM expects DOM output, but
      // we're in renderHTML (serialization) so the string child
      // becomes plain text. NodeView-based rendering is the right
      // path for live in-editor display; see MathInlineView usage.
      renderKatex(expr, false),
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("span");
      dom.setAttribute("data-math", "inline");
      dom.className = "somverba-math somverba-math--inline";
      dom.setAttribute("data-expr", String(node.attrs.expr ?? ""));
      dom.innerHTML = renderKatex(String(node.attrs.expr ?? ""), false);
      dom.title = String(node.attrs.expr ?? "");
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
        ({ chain }) =>
          chain()
            .focus()
            .insertContent({ type: "mathInline", attrs: { expr } })
            .run(),
      insertMathBlock:
        ({ expr }) =>
        ({ chain }) =>
          chain()
            .focus()
            .insertContent({ type: "mathBlock", attrs: { expr } })
            .run(),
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
        parseHTML: (el: HTMLElement) => el.getAttribute("data-expr") ?? "",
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
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-math": "block",
        class: "somverba-math somverba-math--block",
      }),
      renderKatex(expr, true),
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("div");
      dom.setAttribute("data-math", "block");
      dom.className = "somverba-math somverba-math--block";
      dom.setAttribute("data-expr", String(node.attrs.expr ?? ""));
      dom.innerHTML = renderKatex(String(node.attrs.expr ?? ""), true);
      dom.title = String(node.attrs.expr ?? "");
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
