import { Node, mergeAttributes } from "@tiptap/core";

/**
 * Manual page + section break block nodes. They're deliberately
 * separate types even though they render identically in the editor
 * — DOCX exports (and eventually a real pagination extension) need
 * to distinguish "start a new page here" from "start a new
 * numbered section here."
 *
 * In the editor:
 *   PageBreak    — dashed horizontal rule labelled "Page break"
 *   SectionBreak — dashed horizontal rule labelled "Section break"
 *
 * In print / PDF:
 *   Both emit `page-break-before: always` so the browser (and
 *   html2pdf via html2canvas -> jsPDF) starts a fresh page.
 *
 * Commands:
 *   editor.commands.insertPageBreak()
 *   editor.commands.insertSectionBreak()
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    breaks: {
      insertPageBreak: () => ReturnType;
      insertSectionBreak: () => ReturnType;
    };
  }
}

const PAGE_BREAK_CLASS = "sv-page-break";
const SECTION_BREAK_CLASS = "sv-section-break";

export const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  parseHTML() {
    return [
      { tag: "div[data-page-break]" },
      // Legacy Word-style pagebreak divs also parse cleanly.
      { tag: "hr[data-page-break]" },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-page-break": "true",
        class: PAGE_BREAK_CLASS,
        // Inline style is required because the CSS class only lives
        // in the app; DOCX-imported / clipboard-copied instances of
        // this node need to keep the "start new page" semantics even
        // when detached from our stylesheet.
        style: "page-break-before: always; break-before: page;",
      }),
      "— Page break —",
    ];
  },

  addNodeView() {
    return () => {
      const dom = document.createElement("div");
      dom.setAttribute("data-page-break", "true");
      dom.className = PAGE_BREAK_CLASS;
      dom.textContent = "— Page break —";
      return { dom };
    };
  },

  addCommands() {
    return {
      insertPageBreak:
        () =>
        ({ chain }) =>
          chain()
            .focus()
            .insertContent({ type: this.name })
            .run(),
    };
  },
});

export const SectionBreak = Node.create({
  name: "sectionBreak",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  parseHTML() {
    return [
      { tag: "div[data-section-break]" },
      { tag: "hr[data-section-break]" },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-section-break": "true",
        class: SECTION_BREAK_CLASS,
        style: "page-break-before: always; break-before: page;",
      }),
      "— Section break —",
    ];
  },

  addNodeView() {
    return () => {
      const dom = document.createElement("div");
      dom.setAttribute("data-section-break", "true");
      dom.className = SECTION_BREAK_CLASS;
      dom.textContent = "— Section break —";
      return { dom };
    };
  },

  addCommands() {
    return {
      // Owned by the SectionBreak extension so removing PageBreak
      // doesn't silently strip the section-break command.
      insertSectionBreak:
        () =>
        ({ chain }) =>
          chain()
            .focus()
            .insertContent({ type: this.name })
            .run(),
    };
  },
});
