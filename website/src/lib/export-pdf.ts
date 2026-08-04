/**
 * Client-side PDF export. Uses html2pdf.js (html2canvas + jsPDF) so
 * the export runs in the browser — no server round-trip, no
 * puppeteer, no chromium.
 *
 * Instead of stuffing the raw editor HTML into a fresh div (which
 * loses every Tailwind Prose + `.sv-editor-image` + table style
 * bound to the parent page), we clone the live `.ProseMirror` node,
 * copy the computed styles onto every descendant, and hand *that*
 * clone to html2pdf. The exported PDF then matches what the user
 * sees on screen instead of unstyled browser defaults.
 */

/**
 * Minimal shape for html2pdf's default export. Enough to typecheck
 * the fluent chain we actually use; anything else stays `unknown`
 * so future refactors are forced through this file rather than
 * spreading across callers.
 */
type Html2PdfOptions = {
  margin?: number | number[];
  filename?: string;
  html2canvas?: Record<string, unknown>;
  jsPDF?: Record<string, unknown>;
  pagebreak?: { mode?: string[] };
};

type JsPdfInstance = {
  internal: {
    getNumberOfPages: () => number;
    pageSize: {
      getWidth: () => number;
      getHeight: () => number;
    };
  };
  setPage: (n: number) => void;
  setFontSize: (size: number) => void;
  setTextColor: (r: number, g?: number, b?: number) => void;
  text: (
    text: string,
    x: number,
    y: number,
    opts?: { align?: string; angle?: number },
  ) => void;
  saveGraphicsState?: () => void;
  restoreGraphicsState?: () => void;
  setGState?: (state: unknown) => void;
  GState?: new (opts: { opacity: number }) => unknown;
};

type Html2PdfChain = {
  set: (opts: Html2PdfOptions) => Html2PdfChain;
  from: (el: HTMLElement) => Html2PdfChain;
  toPdf: () => Html2PdfChain;
  get: (
    kind: "pdf",
    callback: (pdf: JsPdfInstance) => void,
  ) => Html2PdfChain;
  save: () => Promise<void>;
};

type Html2PdfFactory = () => Html2PdfChain;

type ExportPdfArgs = {
  title: string;
  editorRoot: HTMLElement;
  fileName: string;
  /**
   * Optional soft cap. If the editor's textContent length exceeds
   * this, we throw before rasterising — html2canvas + jsPDF
   * saturates the main thread linearly with document size, and a
   * runaway 200-page export locks the tab.
   */
  maxChars?: number;
  /** Text rendered inside a running header on every page. */
  header?: string;
  /** Text rendered inside a running footer on every page. */
  footer?: string;
  /** Optional watermark; drawn diagonally behind body content. */
  watermark?: string;
  /** jsPDF paper format token. */
  paperSize?: "Letter" | "A4" | "Legal" | "A5";
  orientation?: "portrait" | "landscape";
};

const DEFAULT_MAX_CHARS = 120_000;

export async function exportEditorToPdf({
  title,
  editorRoot,
  fileName,
  maxChars = DEFAULT_MAX_CHARS,
  header,
  footer,
  watermark,
  paperSize = "Letter",
  orientation = "portrait",
}: ExportPdfArgs): Promise<{ watermarkDropped: boolean }> {
  if (typeof window === "undefined") {
    throw new Error("PDF export can only run in the browser.");
  }

  const textLength = editorRoot.textContent?.length ?? 0;
  if (textLength > maxChars) {
    throw new Error(
      `Document is too long for browser PDF export (${textLength.toLocaleString()} chars, cap ${maxChars.toLocaleString()}). Try Export → DOCX or split the document.`,
    );
  }

  const mod: unknown = await import("html2pdf.js");
  const html2pdf = pickHtml2Pdf(mod);
  if (html2pdf === null) {
    throw new Error(
      "PDF export library failed to load — the html2pdf.js shape changed. Update lib/export-pdf.ts.",
    );
  }

  const container = document.createElement("div");
  const widthPx = pageWidthPx(paperSize, orientation);
  container.style.width = widthPx;
  // Scale padding to page width (~6%) so landscape / small paper
  // doesn't produce very narrow lines from a fixed 48px gutter.
  const pxNum = Number.parseInt(widthPx, 10);
  const pad = Number.isFinite(pxNum)
    ? `${Math.max(24, Math.round(pxNum * 0.06))}px`
    : "48px";
  container.style.padding = pad;
  container.style.color = "#111";
  container.style.background = "#fff";
  container.style.fontFamily =
    "system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif";
  container.style.fontSize = "14px";
  container.style.lineHeight = "1.6";

  const heading = document.createElement("h1");
  heading.textContent = title;
  heading.style.margin = "0 0 24px";
  heading.style.fontSize = "28px";
  heading.style.fontWeight = "600";
  container.appendChild(heading);

  // Clone the live editor node so the PDF inherits its styling.
  // Then walk both trees in lockstep and copy the computed styles
  // from the source onto the clone as inline styles — html2canvas
  // only sees inline + external stylesheets, so without this the
  // clone would render with browser defaults.
  const clone = editorRoot.cloneNode(true) as HTMLElement;
  inlineComputedStyles(editorRoot, clone);
  container.appendChild(clone);

  container.style.position = "fixed";
  container.style.left = "-10000px";
  container.style.top = "0";
  document.body.appendChild(container);

  // Hoisted so the return statement after the finally block can see
  // it — flipped to true from inside the jsPDF hook when the
  // graphics-state API needed for opacity is missing.
  let watermarkDropped = false;
  try {
    // Header + footer are drawn PER PAGE via jsPDF.text after
    // html2pdf finishes rasterising. Adding them to the offscreen
    // container only puts them on the first / last page since
    // html2pdf paginates around fixed DOM. Page numbers use
    // jsPDF's internal counter so they follow the actual page count.
    const trimmedHeader = header?.trim() ?? "";
    const trimmedFooter = footer?.trim() ?? "";
    const trimmedWatermark = watermark?.trim() ?? "";
    await html2pdf()
      .set({
        margin: [15, 10, 15, 10],
        filename: fileName,
        html2canvas: { scale: 1.5, useCORS: true, backgroundColor: "#ffffff" },
        jsPDF: {
          unit: "mm",
          format: paperSize.toLowerCase(),
          orientation,
        },
        pagebreak: { mode: ["css", "legacy"] },
      })
      .from(container)
      .toPdf()
      .get("pdf", (pdf) => {
        const pageCount = pdf.internal.getNumberOfPages();
        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();
        for (let i = 1; i <= pageCount; i++) {
          pdf.setPage(i);

          // Watermark. jsPDF draws in painter's order and the
          // html2canvas raster was committed during `.toPdf()` above,
          // so this actually lands ON TOP of the content — the
          // low-opacity GState is what makes it read as a
          // background stamp instead of a black diagonal blocker.
          //
          // If GState APIs are unavailable (older jsPDF or a
          // stripped shim), we SKIP the draw entirely rather than
          // fall through to opaque black text on top of content —
          // an unreadable watermark is worse than none.
          //
          // Follow-up: a true "behind text" watermark needs the
          // string to be injected into the offscreen container
          // before html2canvas rasterises it.
          if (trimmedWatermark) {
            const save = pdf.saveGraphicsState;
            const restore = pdf.restoreGraphicsState;
            const gsSet = pdf.setGState;
            const GState = pdf.GState;
            if (save && restore && gsSet && GState) {
              save.call(pdf);
              gsSet.call(pdf, new GState({ opacity: 0.12 }));
              pdf.setFontSize(80);
              pdf.setTextColor(160, 160, 160);
              pdf.text(trimmedWatermark, pageWidth / 2, pageHeight / 2, {
                align: "center",
                angle: 30,
              });
              restore.call(pdf);
            } else if (!watermarkDropped) {
              // Flag once so the caller can toast a single warning
              // rather than one per page. Also log for support:
              // this happens with older html2pdf/jsPDF bundles.
              watermarkDropped = true;
              console.warn(
                "PDF watermark skipped: jsPDF graphics-state API unavailable in this bundle.",
              );
            }
          }

          pdf.setFontSize(9);
          pdf.setTextColor(120, 120, 120);
          if (trimmedHeader) {
            pdf.text(trimmedHeader, pageWidth / 2, 8, { align: "center" });
          }
          if (trimmedFooter) {
            pdf.text(trimmedFooter, pageWidth / 2, pageHeight - 6, {
              align: "center",
            });
          }
          // Always emit a small "N of M" page counter — the reviewer
          // called out that the ribbon labels imply per-page output;
          // this gives users a visible page indicator even when they
          // haven't set a custom footer.
          pdf.text(`${i} / ${pageCount}`, pageWidth - 10, pageHeight - 6, {
            align: "right",
          });
        }
      })
      .save();
  } finally {
    container.remove();
  }
  return { watermarkDropped };
}

/**
 * Approximate the target page width in pixels (96 dpi) so the
 * offscreen container matches jsPDF's chosen paper. The container
 * width doesn't need to be exact — html2pdf downscales — but a
 * close match keeps the on-screen editor's proportions.
 */
function pageWidthPx(
  size: "Letter" | "A4" | "Legal" | "A5",
  orientation: "portrait" | "landscape",
): string {
  const widthInches =
    size === "A4"
      ? 8.27
      : size === "A5"
        ? 5.83
        : size === "Legal"
          ? 8.5
          : 8.5; // Letter
  const heightInches =
    size === "A4"
      ? 11.69
      : size === "A5"
        ? 8.27
        : size === "Legal"
          ? 14
          : 11; // Letter
  const inches = orientation === "landscape" ? heightInches : widthInches;
  return `${Math.round(inches * 96)}px`;
}

/**
 * html2pdf.js publishes its factory as `module.default` under most
 * bundlers but bare `module` in a few legacy ones. Probe both, and
 * fall back to `null` (which the caller turns into a friendly error)
 * rather than blindly casting to a function type.
 */
function pickHtml2Pdf(mod: unknown): Html2PdfFactory | null {
  if (typeof mod === "function") return mod as Html2PdfFactory;
  if (mod !== null && typeof mod === "object") {
    const maybeDefault = (mod as { default?: unknown }).default;
    if (typeof maybeDefault === "function") {
      return maybeDefault as Html2PdfFactory;
    }
  }
  return null;
}

/**
 * Walk `source` and `clone` in parallel and inline the computed
 * styles from the former onto the latter. We copy a curated list
 * of properties (colors, typography, spacing, borders, table
 * layout) rather than the full computed-style bag — that keeps the
 * inline `style` attribute small enough that html2canvas doesn't
 * choke, and avoids leaking width/height layout values that would
 * fight the A4 container we're targeting.
 */
const STYLE_PROPS = [
  "color",
  "background-color",
  "background",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "text-align",
  "text-decoration",
  "text-transform",
  "line-height",
  "letter-spacing",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-collapse",
  "border-radius",
  "list-style-type",
  "list-style-position",
  "vertical-align",
  "text-indent",
];

function inlineComputedStyles(source: Element, clone: Element): void {
  if (
    !(source instanceof HTMLElement) ||
    !(clone instanceof HTMLElement)
  ) {
    return;
  }
  const cs = window.getComputedStyle(source);
  const cloneStyle = clone.style;
  for (const prop of STYLE_PROPS) {
    const value = cs.getPropertyValue(prop);
    if (value && value !== "initial" && value !== "normal") {
      cloneStyle.setProperty(prop, value);
    }
  }
  const sourceKids = source.children;
  const cloneKids = clone.children;
  const n = Math.min(sourceKids.length, cloneKids.length);
  for (let i = 0; i < n; i++) {
    inlineComputedStyles(sourceKids[i], cloneKids[i]);
  }
}
