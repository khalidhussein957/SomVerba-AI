import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * Doc-level page-layout attributes. Attaches four global attributes
 * to the `doc` node so page setup travels with the document JSON:
 *
 *   paperSize     — "A4" | "Letter" | "Legal" | "A5"
 *   orientation   — "portrait" | "landscape"
 *   margin        — "narrow" | "normal" | "wide"
 *   headerText    — optional page-header text (print/PDF only)
 *   footerText    — optional page-footer text (print/PDF only)
 *
 * We keep the on-screen editor rendering CSS-driven (max-width +
 * padding via the applied dataset attributes) rather than trying to
 * simulate real pagination — Tiptap has no native page break, and a
 * hand-rolled paginator would fight the collab layer. Print / PDF
 * export honours the choices via `@page` rules keyed on the same
 * `data-*` attributes.
 *
 * Commands:
 *   editor.commands.setPaperSize("A4")
 *   editor.commands.setOrientation("landscape")
 *   editor.commands.setMargin("wide")
 *   editor.commands.setPageHeader("My header")
 *   editor.commands.setPageFooter("My footer")
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    pageLayout: {
      setPaperSize: (size: PaperSize) => ReturnType;
      setOrientation: (o: Orientation) => ReturnType;
      setMargin: (m: MarginPreset) => ReturnType;
      setPageHeader: (text: string) => ReturnType;
      setPageFooter: (text: string) => ReturnType;
      setWatermark: (text: string) => ReturnType;
    };
  }
}

export type PaperSize = "A4" | "Letter" | "Legal" | "A5";
export type Orientation = "portrait" | "landscape";
export type MarginPreset = "narrow" | "normal" | "wide";

const PAGE_LAYOUT_ATTRS = [
  "paperSize",
  "orientation",
  "margin",
  "headerText",
  "footerText",
  "watermark",
] as const;

const pageLayoutPluginKey = new PluginKey("pageLayoutClass");

export const PageLayout = Extension.create({
  name: "pageLayout",

  addGlobalAttributes() {
    return [
      {
        types: ["doc"],
        attributes: {
          paperSize: { default: "Letter" },
          orientation: { default: "portrait" },
          margin: { default: "normal" },
          headerText: { default: "" },
          footerText: { default: "" },
          watermark: { default: "" },
        },
      },
    ];
  },

  addCommands() {
    const patch = <K extends string, V>(name: K, value: V) =>
      ({ tr, state, dispatch }: import("@tiptap/core").CommandProps) => {
        if (!dispatch) return true;
        tr.setDocAttribute(name, value as never);
        dispatch(tr);
        void state;
        return true;
      };
    return {
      setPaperSize: (size: PaperSize) => patch("paperSize", size),
      setOrientation: (o: Orientation) => patch("orientation", o),
      setMargin: (m: MarginPreset) => patch("margin", m),
      setPageHeader: (text: string) => patch("headerText", text),
      setPageFooter: (text: string) => patch("footerText", text),
      setWatermark: (text: string) => patch("watermark", text),
    };
  },

  /**
   * Sync the doc's layout attributes onto the editor root's
   * `data-*` attributes so CSS can react without a full re-render.
   * The plugin re-applies on every transaction; setting a data
   * attribute that already has the same value is a no-op.
   */
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pageLayoutPluginKey,
        view: (view) => {
          // Cache the last-applied attrs object so we can short-
          // circuit `setAttribute` calls on every keystroke — most
          // transactions leave doc.attrs alone, and setAttribute
          // still touches the attribute node even when the value is
          // unchanged.
          let lastAttrs: unknown = null;
          const apply = () => {
            const attrs = view.state.doc.attrs;
            if (attrs === lastAttrs) return;
            lastAttrs = attrs;
            for (const key of PAGE_LAYOUT_ATTRS) {
              const value = String((attrs as Record<string, unknown>)[key] ?? "");
              const dataKey =
                key === "headerText"
                  ? "data-page-header"
                  : key === "footerText"
                    ? "data-page-footer"
                    : key === "watermark"
                      ? "data-page-watermark"
                      : `data-page-${key.toLowerCase()}`;
              view.dom.setAttribute(dataKey, value);
            }
          };
          apply();
          return {
            update: apply,
          };
        },
      }),
    ];
  },
});
