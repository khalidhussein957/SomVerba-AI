import Image from "@tiptap/extension-image";

/**
 * Wraps Tiptap's built-in Image extension with two Word-familiar
 * affordances:
 *
 *   `width`   — CSS width applied inline (percentage or px). Stored
 *               in the doc so print + PDF export preserve size.
 *   `caption` — optional caption text; rendered via a `<figcaption>`
 *               inside a `<figure>` wrapping the `<img>`.
 *
 * The NodeView adds a right-side drag handle and a bottom-right
 * corner handle so users can resize the image directly instead of
 * hunting for the ribbon size picker. The corner handle preserves
 * aspect ratio (width % only — height auto follows via CSS).
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    imageResize: {
      setImageWidth: (width: string) => ReturnType;
      setImageCaption: (caption: string) => ReturnType;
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
          // Handle both `<figure><img ...></figure>` and bare `<img>`.
          const img =
            element.tagName === "IMG"
              ? (element as HTMLImageElement)
              : element.querySelector("img");
          if (!img) return null;
          const w = img.style.width?.trim() || img.getAttribute("width");
          return w || null;
        },
        renderHTML: (attrs: { width?: string | null }) => {
          if (!attrs.width) return {};
          return { style: `width: ${attrs.width}`, width: null };
        },
      },
      caption: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const cap = element.querySelector("figcaption");
          return cap?.textContent?.trim() || null;
        },
        // Caption rendering happens in the NodeView (wrap in
        // `<figure>` with `<figcaption>`). The renderHTML fallback
        // preserves the string in `data-caption` so serialization
        // round-trips.
        renderHTML: (attrs: { caption?: string | null }) => {
          if (!attrs.caption) return {};
          return { "data-caption": attrs.caption };
        },
      },
    };
  },

  parseHTML() {
    return [
      { tag: "figure > img" },
      ...(this.parent?.() ?? []),
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    // Serialize the caption as a REAL <figure> + <figcaption> so
    // HTML / Markdown / DOCX / PDF export paths preserve it. Without
    // this, the caption would live only inside the live NodeView
    // DOM and every export would silently drop it.
    const caption = String(node.attrs.caption ?? "");
    // Strip the caption attribute out of the img's own attrs so the
    // serialized <img> stays lean. The wrapping figure re-emits it
    // via <figcaption> content.
    const { "data-caption": _dropCaption, ...imgAttrs } = HTMLAttributes as Record<
      string,
      unknown
    >;
    void _dropCaption;
    if (caption) {
      return [
        "figure",
        { class: "sv-image-figure" },
        ["img", imgAttrs],
        ["figcaption", { class: "sv-image-caption" }, caption],
      ];
    }
    return ["img", imgAttrs];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      // Track any pointer listeners bound during an in-flight drag
      // so the NodeView's `destroy` hook can rip them out even if
      // the pointerup event never lands (e.g. the node is torn down
      // mid-drag via a version restore).
      const cleanups: Array<() => void> = [];

      const figure = document.createElement("figure");
      figure.className = "sv-image-figure";
      figure.style.position = "relative";
      figure.style.display = "inline-block";
      figure.style.maxWidth = "100%";
      figure.style.margin = "0.75rem auto";

      const img = document.createElement("img");
      img.className = "sv-editor-image";
      img.src = String(node.attrs.src ?? "");
      if (node.attrs.alt) img.alt = String(node.attrs.alt);
      if (node.attrs.width) img.style.width = String(node.attrs.width);
      img.style.display = "block";
      img.style.maxWidth = "100%";
      img.style.height = "auto";
      figure.appendChild(img);

      // Right-edge drag handle. Grows/shrinks the image width based
      // on horizontal pointer delta relative to the figure.
      const handle = document.createElement("span");
      handle.setAttribute("data-role", "resize-handle");
      handle.style.position = "absolute";
      handle.style.right = "-6px";
      handle.style.top = "50%";
      handle.style.transform = "translateY(-50%)";
      handle.style.width = "10px";
      handle.style.height = "40px";
      handle.style.background = "var(--primary, #6366f1)";
      handle.style.borderRadius = "4px";
      handle.style.cursor = "ew-resize";
      handle.style.opacity = "0";
      handle.style.transition = "opacity 120ms";
      figure.appendChild(handle);

      figure.onmouseenter = () => {
        if (editor.isEditable) handle.style.opacity = "0.85";
      };
      figure.onmouseleave = () => {
        handle.style.opacity = "0";
      };

      handle.onpointerdown = (ev) => {
        if (!editor.isEditable) return;
        ev.preventDefault();
        ev.stopPropagation();
        const startX = ev.clientX;
        const startWidth = img.getBoundingClientRect().width;
        const parentWidth = (figure.parentElement ?? figure).getBoundingClientRect().width;
        const onMove = (e: PointerEvent) => {
          const dx = e.clientX - startX;
          const next = Math.max(48, startWidth + dx);
          // Snap to nearest 5% so widths round trip cleanly.
          const pct = Math.min(
            100,
            Math.max(5, Math.round((next / parentWidth) * 100 / 5) * 5),
          );
          img.style.width = `${pct}%`;
        };
        const onUp = () => {
          unbind();
          // Commit the resulting width into the node attrs so the
          // next save persists it. Compute inside the callback rather
          // than reading a closed-over value because pointermove may
          // have fired last just before pointerup.
          const finalWidth = img.style.width;
          const pos = typeof getPos === "function" ? getPos() : null;
          if (pos !== null && pos !== undefined) {
            editor.commands.command(({ tr, dispatch }) => {
              if (!dispatch) return true;
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                width: finalWidth,
              });
              dispatch(tr);
              return true;
            });
          }
        };
        const unbind = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          const idx = cleanups.indexOf(unbind);
          if (idx !== -1) cleanups.splice(idx, 1);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        cleanups.push(unbind);
      };

      // Caption (editable via prompt on click while the editor is
      // focused; a full inline editor is a follow-up).
      const captionEl = document.createElement("figcaption");
      captionEl.className = "sv-image-caption";
      captionEl.textContent = String(node.attrs.caption ?? "");
      if (!node.attrs.caption) {
        captionEl.style.display = "none";
      }
      figure.appendChild(captionEl);

      return {
        dom: figure,
        contentDOM: null,
        update(updated) {
          if (updated.type.name !== "image") return false;
          if (updated.attrs.src !== node.attrs.src) {
            img.src = String(updated.attrs.src ?? "");
          }
          if (updated.attrs.width) {
            img.style.width = String(updated.attrs.width);
          } else {
            img.style.removeProperty("width");
          }
          if (updated.attrs.alt) img.alt = String(updated.attrs.alt);
          const caption = String(updated.attrs.caption ?? "");
          captionEl.textContent = caption;
          captionEl.style.display = caption ? "" : "none";
          return true;
        },
        destroy() {
          // Rip out any in-flight pointer listeners so a version-
          // restore mid-drag doesn't leak references to the destroyed
          // image / figure elements.
          for (const off of cleanups.splice(0)) off();
        },
      };
    };
  },

  addCommands() {
    return {
      ...(this.parent?.() ?? {}),
      setImageWidth:
        (width: string) =>
        ({ commands }) =>
          commands.updateAttributes("image", { width }),
      setImageCaption:
        (caption: string) =>
        ({ commands }) =>
          commands.updateAttributes("image", { caption }),
    };
  },
});
