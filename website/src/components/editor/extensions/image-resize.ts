import Image from "@tiptap/extension-image";

/**
 * Wraps Tiptap's built-in Image extension so we can persist a `width`
 * attribute (rendered as inline `style="width: 50%"`). The Insert
 * ribbon shows size presets (25/50/75/100%) when the caret is inside
 * an image, giving Word-familiar quick resizing without pulling in
 * a full drag-handle NodeView.
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    imageResize: {
      setImageWidth: (width: string) => ReturnType;
    };
  }
}

export const ImageWithResize = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const w = element.style.width?.trim() || element.getAttribute("width");
          return w || null;
        },
        renderHTML: (attrs: { width?: string | null }) => {
          if (!attrs.width) return {};
          // Prefer CSS width so relative sizes work. Explicitly set
          // the HTML `width` attribute to an empty string so
          // Tiptap's base Image extension can't ALSO emit a legacy
          // `width="…"` attribute that fights the inline style —
          // Word / PDF exporters that read whichever attribute they
          // like first would otherwise pick the wrong one.
          return { style: `width: ${attrs.width}`, width: null };
        },
      },
    };
  },

  addCommands() {
    return {
      ...(this.parent?.() ?? {}),
      setImageWidth:
        (width: string) =>
        ({ commands }) =>
          commands.updateAttributes("image", { width }),
    };
  },
});
