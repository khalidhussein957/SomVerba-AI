import { Extension } from "@tiptap/core";

/**
 * Adds a `listStyle` attribute to ordered lists so users can pick
 * between numeric (default), alphabetical (a/A), and Roman-numeral
 * (i/I) numbering — a Word-familiar affordance the base
 * `OrderedList` extension doesn't expose.
 *
 * Renders as the HTML `type` attribute on `<ol>` for maximum
 * portability (email clients, DOCX export, print).
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    listStyle: {
      setOrderedListStyle: (
        style: "1" | "a" | "A" | "i" | "I",
      ) => ReturnType;
    };
  }
}

export const ListStyle = Extension.create({
  name: "listStyle",

  addOptions() {
    return {
      types: ["orderedList"],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          listStyle: {
            default: null,
            parseHTML: (element: HTMLElement) => element.getAttribute("type"),
            renderHTML: (attrs: { listStyle?: string | null }) => {
              if (!attrs.listStyle) return {};
              return { type: attrs.listStyle };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setOrderedListStyle:
        (style: "1" | "a" | "A" | "i" | "I") =>
        ({ editor, commands }) => {
          // updateAttributes silently succeeds even when the caret
          // isn't inside an ordered list, leaving the user wondering
          // why the numbering didn't change. Refuse explicitly so the
          // ribbon can surface a helpful "select a numbered list
          // first" toast.
          if (!editor.isActive("orderedList")) return false;
          return commands.updateAttributes("orderedList", { listStyle: style });
        },
    };
  },
});
