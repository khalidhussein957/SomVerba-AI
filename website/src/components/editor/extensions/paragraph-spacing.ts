import { Extension } from "@tiptap/core";

/**
 * Word-style block-level paragraph controls the base editor doesn't
 * ship: `space before`, `space after`, and `hanging indent`. All
 * three attach as global attributes to `paragraph` + `heading` so
 * the ribbon Layout tab can drive them.
 *
 * Values are strings so the caller controls units — "12px" / "0.5em"
 * / "0" all render fine. We store them raw and re-emit them as
 * inline styles (`margin-top`, `margin-bottom`, `text-indent` +
 * `padding-left` for hanging indent). Round-tripping through parseHTML
 * lets copy-paste preserve the spacing.
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    paragraphSpacing: {
      setSpaceBefore: (value: string) => ReturnType;
      setSpaceAfter: (value: string) => ReturnType;
      setHangingIndent: (value: string) => ReturnType;
      unsetSpaceBefore: () => ReturnType;
      unsetSpaceAfter: () => ReturnType;
      unsetHangingIndent: () => ReturnType;
    };
  }
}

export const ParagraphSpacing = Extension.create({
  name: "paragraphSpacing",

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
          spaceBefore: {
            default: null,
            parseHTML: (el: HTMLElement) => {
              const v = el.style.marginTop?.trim();
              if (!v || v === "0" || v === "0px") return null;
              return v;
            },
            renderHTML: (attrs: { spaceBefore?: string | null }) => {
              if (!attrs.spaceBefore) return {};
              return { style: `margin-top: ${attrs.spaceBefore}` };
            },
          },
          spaceAfter: {
            default: null,
            parseHTML: (el: HTMLElement) => {
              const v = el.style.marginBottom?.trim();
              if (!v || v === "0" || v === "0px") return null;
              return v;
            },
            renderHTML: (attrs: { spaceAfter?: string | null }) => {
              if (!attrs.spaceAfter) return {};
              return { style: `margin-bottom: ${attrs.spaceAfter}` };
            },
          },
          hangingIndent: {
            default: null,
            parseHTML: (el: HTMLElement) => {
              // Hanging indent has a specific signature: negative
              // `text-indent` PLUS matching positive `padding-left`.
              // Plain `padding-left` alone (e.g. pasted from Google
              // Docs) is intentionally ignored — nothing else in the
              // schema reads it and preserving it here would emit an
              // inline style that doesn't match a hanging-indent
              // behaviour on re-render.
              const ti = el.style.textIndent?.trim();
              const pl = el.style.paddingLeft?.trim();
              if (!ti || !pl || !ti.startsWith("-")) return null;
              return pl;
            },
            renderHTML: (attrs: { hangingIndent?: string | null }) => {
              if (!attrs.hangingIndent) return {};
              return {
                style: `padding-left: ${attrs.hangingIndent}; text-indent: -${attrs.hangingIndent}`,
              };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    // Pick the block type currently containing the selection and
    // patch it. `updateAttributes` returns true even for non-active
    // types (ProseMirror considers the transaction valid regardless
    // of whether any node matched), so a `paragraph || heading`
    // fallback would never advance past the first branch — the
    // heading case would silently do nothing.
    const set =
      (name: string, value: string | null) =>
      ({ editor, commands }: import("@tiptap/core").CommandProps) => {
        const patch: Record<string, string | null> = { [name]: value };
        if (editor.isActive("heading")) {
          return commands.updateAttributes("heading", patch);
        }
        return commands.updateAttributes("paragraph", patch);
      };
    return {
      setSpaceBefore: (value: string) => set("spaceBefore", value),
      setSpaceAfter: (value: string) => set("spaceAfter", value),
      setHangingIndent: (value: string) => set("hangingIndent", value),
      unsetSpaceBefore: () => set("spaceBefore", null),
      unsetSpaceAfter: () => set("spaceAfter", null),
      unsetHangingIndent: () => set("hangingIndent", null),
    };
  },
});
