import { Extension } from "@tiptap/core";

/**
 * Line-height mark on paragraphs and headings. Word-style values
 * (1.0 / 1.15 / 1.5 / 2.0 / 2.5 / 3.0) live at the block level so
 * they apply to the whole paragraph, not a text span.
 *
 * Usage:
 *   editor.chain().focus().setLineHeight("1.5").run();
 *   editor.chain().focus().unsetLineHeight().run();
 *   editor.getAttributes("paragraph").lineHeight; // -> "1.5" | null
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    lineHeight: {
      setLineHeight: (value: string) => ReturnType;
      unsetLineHeight: () => ReturnType;
    };
  }
}

export const LineHeight = Extension.create({
  name: "lineHeight",

  addOptions() {
    return {
      types: ["paragraph", "heading"],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element: HTMLElement) => {
              const raw = element.style.lineHeight;
              return raw ? raw : null;
            },
            renderHTML: (attrs: { lineHeight?: string | null }) => {
              if (!attrs.lineHeight) return {};
              return { style: `line-height: ${attrs.lineHeight}` };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setLineHeight:
        (value: string) =>
        ({ commands }) => {
          return this.options.types
            .map((type: string) => commands.updateAttributes(type, { lineHeight: value }))
            .every(Boolean);
        },
      unsetLineHeight:
        () =>
        ({ commands }) => {
          return this.options.types
            .map((type: string) => commands.resetAttributes(type, "lineHeight"))
            .every(Boolean);
        },
    };
  },
});
