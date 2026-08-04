import { Node, mergeAttributes } from "@tiptap/core";

/**
 * Multi-column body region. Wraps its child blocks in a container
 * that renders as CSS `column-count` on-screen and as `w:cols` in
 * the DOCX exporter (translator picks up the `count` attribute).
 *
 * Users can nest paragraphs, headings, lists, and images inside a
 * columns block. Nested columns aren't supported (schema disallows
 * via `content` restricting to block content and the exporter would
 * flatten anyway).
 *
 * Commands:
 *   editor.commands.insertColumns(2)
 *   editor.commands.insertColumns(3)
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    columns: {
      insertColumns: (count: 2 | 3) => ReturnType;
      setColumnCount: (count: 2 | 3) => ReturnType;
    };
  }
}

export const Columns = Node.create({
  name: "columns",
  group: "block",
  // Explicit content list — `block+` would include `columns` itself
  // (since this node lives in the `block` group), enabling
  // arbitrarily nested columns which neither the editor nor the
  // DOCX exporter is prepared for. Enumerate the non-recursive
  // block types instead. Extensions added later that need to live
  // inside a columns region should be added here.
  content:
    "(paragraph|heading|bulletList|orderedList|blockquote|codeBlock|image|table|horizontalRule)+",
  defining: true,

  addAttributes() {
    return {
      count: {
        default: 2,
        parseHTML: (el: HTMLElement) => {
          const raw = el.getAttribute("data-column-count");
          const n = raw ? Number.parseInt(raw, 10) : 2;
          return n === 3 ? 3 : 2;
        },
        renderHTML: (attrs: { count: number }) => ({
          "data-column-count": String(attrs.count),
          // Only emit the count here — `column-gap` lives in the
          // `.sv-columns` CSS rule as the single source of truth so
          // an author theming the editor can override it without
          // fighting inline styles.
          style: `column-count: ${attrs.count};`,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-columns]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-columns": "true",
        class: "sv-columns",
      }),
      0,
    ];
  },

  addCommands() {
    return {
      insertColumns:
        (count: 2 | 3) =>
        ({ chain }) =>
          chain()
            .focus()
            .insertContent({
              type: this.name,
              attrs: { count },
              content: [
                { type: "paragraph" },
                { type: "paragraph" },
              ],
            })
            .run(),
      setColumnCount:
        (count: 2 | 3) =>
        ({ editor, commands }) => {
          if (!editor.isActive(this.name)) return false;
          return commands.updateAttributes(this.name, { count });
        },
    };
  },
});
