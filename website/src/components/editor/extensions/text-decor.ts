import { Extension } from "@tiptap/core";

/**
 * Small caps + letter-spacing marks that piggyback on Tiptap's
 * `TextStyle` mark. `TextStyle` stores arbitrary inline styles on a
 * `<span>`; we add two attributes here:
 *
 *   `smallCaps`  — boolean, renders `font-variant: small-caps`
 *   `letterSpacing` — string ("normal" / "0.05em" / "-0.02em" etc.),
 *                     renders `letter-spacing: <value>`
 *
 * Requires `TextStyle` to be present in the editor's extension list.
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textDecor: {
      setSmallCaps: (enabled: boolean) => ReturnType;
      unsetSmallCaps: () => ReturnType;
      setLetterSpacing: (value: string) => ReturnType;
      unsetLetterSpacing: () => ReturnType;
    };
  }
}

export const TextDecor = Extension.create({
  name: "textDecor",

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
          smallCaps: {
            default: null,
            parseHTML: (element: HTMLElement) =>
              element.style.fontVariant === "small-caps" ? true : null,
            renderHTML: (attrs: { smallCaps?: boolean | null }) => {
              if (!attrs.smallCaps) return {};
              return { style: "font-variant: small-caps" };
            },
          },
          letterSpacing: {
            default: null,
            parseHTML: (element: HTMLElement) => {
              const v = element.style.letterSpacing?.trim();
              // Reject "normal" + empty so repeated paste/copy cycles
              // don't stack `letter-spacing: normal` on every span
              // and bloat the DOM. Any *explicit* value survives.
              if (!v || v === "normal") return null;
              return v;
            },
            renderHTML: (attrs: { letterSpacing?: string | null }) => {
              if (!attrs.letterSpacing) return {};
              return { style: `letter-spacing: ${attrs.letterSpacing}` };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setSmallCaps:
        (enabled: boolean) =>
        ({ chain }) =>
          enabled
            ? chain().setMark("textStyle", { smallCaps: true }).run()
            : chain()
                .setMark("textStyle", { smallCaps: null })
                .removeEmptyTextStyle()
                .run(),
      unsetSmallCaps:
        () =>
        ({ chain }) =>
          chain()
            .setMark("textStyle", { smallCaps: null })
            .removeEmptyTextStyle()
            .run(),
      setLetterSpacing:
        (value: string) =>
        ({ chain }) =>
          chain().setMark("textStyle", { letterSpacing: value }).run(),
      unsetLetterSpacing:
        () =>
        ({ chain }) =>
          chain()
            .setMark("textStyle", { letterSpacing: null })
            .removeEmptyTextStyle()
            .run(),
    };
  },
});
