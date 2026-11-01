import { Extension } from "@tiptap/core";

/**
 * Small font-size mark that piggybacks on Tiptap's `TextStyle` mark.
 * TextStyle stores arbitrary inline styles on a `<span>`; we add a
 * `fontSize` attribute that renders / parses `style="font-size: …"`.
 *
 * Usage in a toolbar:
 *   editor.chain().focus().setFontSize("14px").run();
 *   editor.chain().focus().unsetFontSize().run();
 *   editor.getAttributes("textStyle").fontSize; // -> "14px" | undefined
 *
 * Requires `TextStyle` to be present in the editor's extension list.
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (size: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
  }
}

export const FontSize = Extension.create({
  name: "fontSize",

  addOptions() {
    return {
      types: ["textStyle"],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element: HTMLElement) => {
              const size = element.style.fontSize;
              return size ? size : null;
            },
            renderHTML: (attrs: { fontSize?: string | null }) => {
              if (!attrs.fontSize) return {};
              return { style: `font-size: ${attrs.fontSize}` };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setFontSize:
        (fontSize: string) =>
        ({ chain }) =>
          chain().setMark("textStyle", { fontSize }).run(),
      unsetFontSize:
        () =>
        ({ chain }) =>
          chain()
            .setMark("textStyle", { fontSize: null })
            .removeEmptyTextStyle()
            .run(),
    };
  },
});
