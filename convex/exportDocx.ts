"use node";

import { ConvexError, v } from "convex/values";
import {
  AlignmentType,
  Bookmark,
  Document,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
} from "docx";
import { api } from "./_generated/api";
import { action } from "./_generated/server";

/**
 * DOCX export. Runs in a Node action because the `docx` package uses
 * Buffer + zip streams the default Convex runtime doesn't support.
 *
 * Contract:
 *   input  → { documentId }
 *   output → { fileName, base64, imageCount } (the client turns the
 *            base64 into a Blob for download; imageCount lets the UI
 *            surface a one-time note about the image placeholder
 *            limitation.)
 *
 * The translator walks the Tiptap ProseMirror JSON node-by-node and
 * emits the equivalent docx primitives. It handles the marks and
 * blocks the editor actually uses today:
 *
 *   Blocks:  paragraph, heading (1–6), bulletList, orderedList,
 *            taskList, blockquote, codeBlock, horizontalRule, table
 *            (with tableHeader + col/rowspan), image (placeholder),
 *            hardBreak
 *   Marks:   bold, italic, underline, strike, code, link, highlight,
 *            textStyle (color / fontFamily / fontSize),
 *            subscript / superscript, smallCaps, letterSpacing
 *
 * Unknown node types render their children as plain text so unknown
 * extensions still produce readable output instead of silently empty
 * sections.
 */

// Convex actions cap return payloads well below 20 MiB. A base64
// expansion adds ~33%, so we refuse >8 MiB of raw DOCX bytes and
// point the operator at a future storage-based path.
const MAX_DOCX_BYTES = 8 * 1024 * 1024;

// ─── Types (subset of the ProseMirror JSON we care about) ─────────

type PMMark = {
  type: string;
  attrs?: Record<string, unknown>;
};

type PMNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  marks?: PMMark[];
  text?: string;
};

// ─── Public action ────────────────────────────────────────────────

export const run = action({
  args: { documentId: v.id("documents") },
  returns: v.object({
    fileName: v.string(),
    base64: v.string(),
    imageCount: v.number(),
  }),
  handler: async (
    ctx,
    { documentId },
  ): Promise<{ fileName: string; base64: string; imageCount: number }> => {
    // Read the document via the existing get query so we inherit its
    // access checks — the caller must already be able to view the doc.
    const doc: {
      title: string;
      contentJson: string;
    } | null = await ctx.runQuery(api.documents.get, { id: documentId });
    if (doc === null) throw new ConvexError("Document not found");
    let json: PMNode;
    try {
      json = JSON.parse(doc.contentJson) as PMNode;
    } catch {
      json = { type: "doc", content: [{ type: "paragraph" }] };
    }
    const body = renderDoc(json);
    const imageCount = countImages(json);

    // Numbering config for ordered lists. `docx` needs an explicit
    // definition per numbering reference — we ship a single reference
    // ("sv-ol") with 6 nested levels alternating between decimal,
    // lower-alpha, and lower-roman, matching Word's default cadence.
    // `body` is now a list of Sections, not a flat block list —
    // `renderDoc` splits on `sectionBreak` and `columns` nodes so
    // Word gets real `w:sectPr` / `w:cols` output instead of a
    // single flat section with fake dividers.
    const dx = new Document({
      creator: "SomVerba AI",
      title: doc.title,
      numbering: {
        config: [
          {
            reference: "sv-ol",
            levels: [
              numberingLevel(0, LevelFormat.DECIMAL, "%1."),
              numberingLevel(1, LevelFormat.LOWER_LETTER, "%2."),
              numberingLevel(2, LevelFormat.LOWER_ROMAN, "%3."),
              numberingLevel(3, LevelFormat.DECIMAL, "%4."),
              numberingLevel(4, LevelFormat.LOWER_LETTER, "%5."),
              numberingLevel(5, LevelFormat.LOWER_ROMAN, "%6."),
            ],
          },
        ],
      },
      sections: body,
    });

    const buffer = await Packer.toBuffer(dx);
    if (buffer.byteLength > MAX_DOCX_BYTES) {
      throw new ConvexError(
        `Exported DOCX is ${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB, above the ${(MAX_DOCX_BYTES / 1024 / 1024).toFixed(0)} MB inline limit. Split the document or use the storage-based export (coming soon).`,
      );
    }
    const base64 = buffer.toString("base64");
    const fileName = `${safeFileName(doc.title)}.docx`;
    return { fileName, base64, imageCount };
  },
});

function numberingLevel(
  level: number,
  format: (typeof LevelFormat)[keyof typeof LevelFormat],
  text: string,
) {
  return {
    level,
    format,
    text,
    alignment: AlignmentType.LEFT,
    style: {
      paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } },
    },
  };
}

// ─── Translator ───────────────────────────────────────────────────

// Module-scoped counters for the anchor bookmarks we drop on
// section and columns nodes. Reset in `renderDoc` at the start of
// every export so ids don't leak between invocations of the action.
let sectionBookmarkCounter = 0;
let columnBookmarkCounter = 0;

// Pull the section-element type straight from the `docx` package's
// Document constructor. Guarantees compile-time coverage when the
// package adds new section options (headers, page size, footnotes)
// so we don't silently ignore them.
type DocxSection = ConstructorParameters<typeof Document>[0]["sections"][number];

/**
 * Walk the top-level content and split into Word sections:
 *   - `columns` becomes its own section with `column: { count }`
 *   - `sectionBreak` closes the current section; the next block
 *     opens a fresh default one
 *   - `pageBreak` stays inside the current section (regular
 *     `pageBreakBefore` paragraph)
 *
 * Any run of "plain" blocks accumulates into a single default
 * section — small docs land as one section like before.
 */
function renderDoc(root: PMNode): DocxSection[] {
  sectionBookmarkCounter = 0;
  columnBookmarkCounter = 0;
  const sections: DocxSection[] = [];
  let current: (Paragraph | Table)[] = [];
  const flush = () => {
    if (current.length === 0) return;
    sections.push({ children: current });
    current = [];
  };
  let pendingSectionBreak = false;
  for (const child of root.content ?? []) {
    if (child.type === "sectionBreak") {
      // Coalesce consecutive sectionBreaks. Emitting one bookmark
      // per break would create N empty sections; a single boundary
      // is what users expect ("go to a new section here").
      pendingSectionBreak = true;
      continue;
    }
    if (pendingSectionBreak) {
      flush();
      const bookmarkId = `sv-section-${sectionBookmarkCounter++}`;
      current.push(
        new Paragraph({
          children: [new Bookmark({ id: bookmarkId, children: [] })],
        }),
      );
      pendingSectionBreak = false;
    }
    if (child.type === "columns") {
      // Emit any accumulated single-column content, then a
      // dedicated multi-column section, then continue single-column.
      flush();
      const count = child.attrs?.count === 3 ? 3 : 2;
      const bookmarkId = `sv-columns-${columnBookmarkCounter++}-${count}`;
      const rendered = (child.content ?? []).flatMap((c) =>
        renderBlock(c, { listLevel: 0 }),
      );
      const columnChildren: (Paragraph | Table)[] = [
        new Paragraph({
          children: [new Bookmark({ id: bookmarkId, children: [] })],
        }),
        ...rendered,
      ];
      // Word rejects a section whose only child is a bookmark-only
      // paragraph on some readers (LibreOffice renders a blank
      // page). Ensure at least one visible paragraph so the
      // multi-column layout has content to flow into.
      if (rendered.length === 0) {
        columnChildren.push(new Paragraph({ children: [] }));
      }
      sections.push({
        properties: {
          column: { count, space: 720 }, // 720 twips ≈ 0.5in gutter
        },
        children: columnChildren,
      });
      continue;
    }
    for (const emitted of renderBlock(child, { listLevel: 0 })) {
      current.push(emitted);
    }
  }
  // Doc ends with a trailing sectionBreak — emit its bookmark
  // paragraph so no boundary is silently dropped.
  if (pendingSectionBreak) {
    flush();
    const bookmarkId = `sv-section-${sectionBookmarkCounter++}`;
    current.push(
      new Paragraph({
        children: [new Bookmark({ id: bookmarkId, children: [] })],
      }),
    );
  }
  flush();
  // Word requires at least one section with at least one child.
  if (sections.length === 0) {
    sections.push({ children: [new Paragraph({ children: [] })] });
  }
  return sections;
}

type Ctx = {
  listLevel: number;
  // Extra left-indent (in twentieths of a point) applied to any
  // paragraph emitted underneath a blockquote. Nested quotes stack.
  indentLeft?: number;
};

function renderBlock(node: PMNode, ctx: Ctx): (Paragraph | Table)[] {
  switch (node.type) {
    case "paragraph":
      return [renderParagraph(node, ctx)];
    case "heading": {
      const level = clamp(
        typeof node.attrs?.level === "number" ? (node.attrs.level as number) : 1,
        1,
        6,
      );
      return [
        renderParagraph(node, ctx, { headingLevel: mapHeadingLevel(level) }),
      ];
    }
    case "blockquote": {
      // Recurse into children with an accumulated indent. This lets
      // nested lists, headings, and tables inside a quote inherit the
      // indent — the previous implementation only handled paragraphs
      // by clone.
      const nested: Ctx = {
        ...ctx,
        indentLeft: (ctx.indentLeft ?? 0) + 720,
      };
      return (node.content ?? []).flatMap((c) => renderBlock(c, nested));
    }
    case "codeBlock":
      return [renderCodeBlock(node, ctx)];
    case "bulletList":
      return renderList(node, "bullet", ctx);
    case "orderedList":
      return renderList(node, "number", ctx);
    case "taskList":
      return renderTaskList(node, ctx);
    case "horizontalRule":
      return [
        new Paragraph({
          border: {
            bottom: { color: "auto", space: 1, style: "single", size: 6 },
          },
        }),
      ];
    case "hardBreak":
      return [new Paragraph({ children: [] })];
    case "pageBreak":
      // `pageBreakBefore: true` alone is enough — adding a
      // `TextRun({ break: 1 })` on top would emit "new page +
      // blank line before next content." Empty children is the
      // canonical docx way to render a pure page break.
      return [new Paragraph({ pageBreakBefore: true })];
    case "sectionBreak": {
      // At the top level, `renderDoc` intercepts sectionBreak and
      // splits into a real Word section — this branch only fires
      // for the rare case of a sectionBreak nested inside another
      // block (blockquote, table cell). Fall back to a plain page
      // break so we don't drop content.
      const bookmarkId = `sv-section-${sectionBookmarkCounter++}`;
      return [
        new Paragraph({
          pageBreakBefore: true,
          children: [new Bookmark({ id: bookmarkId, children: [] })],
        }),
      ];
    }
    case "image": {
      // No fetch inside the translator; drop a placeholder run that
      // references the src so the exported document at least points
      // at the asset. Client surfaces a note about this limitation.
      const src = String(node.attrs?.src ?? "");
      const alt = String(node.attrs?.alt ?? "image");
      return [
        new Paragraph({
          indent: indentFromCtx(ctx),
          children: [
            new TextRun({
              text: `[Image: ${alt}${src ? ` — ${src}` : ""}]`,
              italics: true,
            }),
          ],
        }),
      ];
    }
    case "table":
      return [renderTable(node, ctx)];
    case "columns": {
      // Top-level `columns` nodes are handled by `renderDoc` and
      // emit real `w:cols` sections. This branch only fires when a
      // columns node has been nested inside another block (which
      // the schema tries to prevent but exports of imported docs
      // could still contain). Flatten the children so no content
      // is lost.
      const count = node.attrs?.count ?? 2;
      const bookmarkId = `sv-columns-${columnBookmarkCounter++}-${count}`;
      return [
        new Paragraph({
          children: [new Bookmark({ id: bookmarkId, children: [] })],
        }),
        ...(node.content ?? []).flatMap((c) => renderBlock(c, ctx)),
      ];
    }
    default:
      return [
        new Paragraph({
          indent: indentFromCtx(ctx),
          children: [new TextRun({ text: collectPlainText(node) })],
        }),
      ];
  }
}

function renderCodeBlock(node: PMNode, ctx: Ctx): Paragraph {
  const text = collectPlainText(node);
  const lines = text.split("\n");
  // Emit ONE paragraph containing runs separated by explicit line
  // breaks so Word shows the code block as a single continuous
  // shaded region instead of N disconnected grey boxes.
  const children: TextRun[] = [];
  lines.forEach((line, i) => {
    if (i > 0) children.push(new TextRun({ break: 1 }));
    children.push(new TextRun({ text: line, font: "Consolas" }));
  });
  return new Paragraph({
    indent: indentFromCtx(ctx),
    children:
      children.length === 0
        ? [new TextRun({ text: "", font: "Consolas" })]
        : children,
    shading: { type: ShadingType.CLEAR, color: "auto", fill: "F5F5F5" },
  });
}

function renderList(
  node: PMNode,
  kind: "bullet" | "number",
  ctx: Ctx,
): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  const level = Math.min(ctx.listLevel, 5); // docx numbering cap
  for (const item of node.content ?? []) {
    for (const child of item.content ?? []) {
      if (child.type === "paragraph") {
        out.push(
          new Paragraph({
            children: paragraphRuns(child),
            indent: indentFromCtx(ctx),
            numbering:
              kind === "number"
                ? { reference: "sv-ol", level }
                : undefined,
            bullet: kind === "bullet" ? { level } : undefined,
          }),
        );
      } else if (child.type === "bulletList" || child.type === "orderedList") {
        // Nested list — recurse with incremented depth so numbering
        // levels advance and bullets render with proper indent.
        for (const emitted of renderList(
          child,
          child.type === "orderedList" ? "number" : "bullet",
          { ...ctx, listLevel: ctx.listLevel + 1 },
        )) {
          out.push(emitted);
        }
      } else {
        for (const emitted of renderBlock(child, ctx)) out.push(emitted);
      }
    }
  }
  return out;
}

function renderTaskList(node: PMNode, ctx: Ctx): Paragraph[] {
  const out: Paragraph[] = [];
  for (const item of node.content ?? []) {
    const checked = item.attrs?.checked === true;
    for (const c of item.content ?? []) {
      const prefix = checked ? "☒ " : "☐ ";
      if (c.type === "paragraph") {
        out.push(
          new Paragraph({
            indent: indentFromCtx(ctx),
            children: [new TextRun({ text: prefix }), ...paragraphRuns(c)],
          }),
        );
      } else {
        out.push(
          new Paragraph({
            indent: indentFromCtx(ctx),
            children: [
              new TextRun({ text: prefix }),
              new TextRun({ text: collectPlainText(c) }),
            ],
          }),
        );
      }
    }
  }
  return out;
}

function renderParagraph(
  node: PMNode,
  ctx: Ctx,
  extra: {
    headingLevel?: (typeof HeadingLevel)[keyof typeof HeadingLevel];
  } = {},
): Paragraph {
  const align = mapAlign(node.attrs?.textAlign as string | undefined);
  return new Paragraph({
    heading: extra.headingLevel,
    alignment: align,
    indent: indentFromCtx(ctx),
    children: paragraphRuns(node),
  });
}

function indentFromCtx(ctx: Ctx): { left: number } | undefined {
  if (!ctx.indentLeft) return undefined;
  return { left: ctx.indentLeft };
}

function paragraphRuns(node: PMNode, forceBold = false): TextRun[] {
  const runs: TextRun[] = [];
  for (const child of node.content ?? []) {
    runs.push(...inlineRuns(child, forceBold));
  }
  if (runs.length === 0) runs.push(new TextRun({ text: "", bold: forceBold }));
  return runs;
}

function inlineRuns(node: PMNode, forceBold = false): TextRun[] {
  if (node.type === "hardBreak") {
    return [new TextRun({ break: 1 })];
  }
  if (node.type !== "text") {
    return [
      new TextRun({ text: collectPlainText(node), bold: forceBold || undefined }),
    ];
  }
  const style = collectMarkStyle(node.marks ?? []);
  const run = new TextRun({
    text: node.text ?? "",
    // OR-in the caller's bold override — used by table header cells
    // so they render bold even when the source text isn't itself
    // marked. Building the TextRun via the public constructor
    // instead of copying `(oldRun as any).options` — the private
    // field isn't a stable docx API.
    bold: style.bold || forceBold || undefined,
    italics: style.italic,
    underline: style.underline ? { type: UnderlineType.SINGLE } : undefined,
    strike: style.strike,
    subScript: style.subscript,
    superScript: style.superscript,
    color: style.color,
    highlight: style.highlight as
      | "yellow"
      | "green"
      | "cyan"
      | "magenta"
      | "red"
      | "black"
      | undefined,
    font: style.font,
    size: style.size, // half-points
    smallCaps: style.smallCaps,
  });
  return [run];
}

type MarkStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  subscript?: boolean;
  superscript?: boolean;
  color?: string;
  highlight?: string;
  font?: string;
  size?: number;
  smallCaps?: boolean;
};

function collectMarkStyle(marks: PMMark[]): MarkStyle {
  const s: MarkStyle = {};
  for (const m of marks) {
    switch (m.type) {
      case "bold":
        s.bold = true;
        break;
      case "italic":
        s.italic = true;
        break;
      case "underline":
        s.underline = true;
        break;
      case "strike":
        s.strike = true;
        break;
      case "subscript":
        s.subscript = true;
        break;
      case "superscript":
        s.superscript = true;
        break;
      case "highlight":
        s.highlight = "yellow";
        break;
      case "textStyle": {
        const attrs = m.attrs ?? {};
        const color = attrs.color as string | undefined;
        if (color && color.startsWith("#")) s.color = color.slice(1);
        else if (color) s.color = color;
        const font = attrs.fontFamily as string | undefined;
        if (font) s.font = font;
        const fs = attrs.fontSize as string | undefined;
        if (fs) {
          // Editor stores font-size as a px string (e.g. "14px").
          // docx TextRun.size is measured in half-points, so we
          // convert px → pt (÷96 × 72) → half-points (×2). The
          // previous implementation skipped px→pt and produced
          // ~2.7× oversized text.
          const num = Number.parseFloat(fs);
          if (Number.isFinite(num)) {
            const halfPoints = Math.round((num / 96) * 72 * 2);
            if (halfPoints > 0) s.size = halfPoints;
          }
        }
        if (attrs.smallCaps === true) s.smallCaps = true;
        break;
      }
    }
  }
  return s;
}

function renderTable(node: PMNode, ctx: Ctx): Table {
  const rows: TableRow[] = [];
  for (const rowNode of node.content ?? []) {
    if (rowNode.type !== "tableRow") continue;
    const cells: TableCell[] = [];
    for (const cellNode of rowNode.content ?? []) {
      const isHeader = cellNode.type === "tableHeader";
      const colspan =
        typeof cellNode.attrs?.colspan === "number"
          ? (cellNode.attrs.colspan as number)
          : undefined;
      const rowspan =
        typeof cellNode.attrs?.rowspan === "number"
          ? (cellNode.attrs.rowspan as number)
          : undefined;
      const cellChildren = (cellNode.content ?? []).flatMap((c) => {
        // Header cells: rebuild each paragraph's runs from the
        // PMNode with a `forceBold` flag, instead of copying
        // TextRun.options (a private field that would break on any
        // docx version bump).
        if (isHeader && c.type === "paragraph") {
          return [new Paragraph({ children: paragraphRuns(c, true) })];
        }
        return renderBlock(c, ctx).filter((p): p is Paragraph => p instanceof Paragraph);
      });
      cells.push(
        new TableCell({
          columnSpan: colspan,
          rowSpan: rowspan,
          shading: isHeader
            ? { type: ShadingType.CLEAR, color: "auto", fill: "EFEFEF" }
            : undefined,
          children:
            cellChildren.length > 0
              ? cellChildren
              : [new Paragraph({ children: [] })],
        }),
      );
    }
    rows.push(new TableRow({ children: cells }));
  }
  return new Table({
    rows,
    width: { size: 100, type: WidthType.PERCENTAGE },
  });
}

// ─── Utilities ────────────────────────────────────────────────────

function collectPlainText(node: PMNode): string {
  if (node.type === "text") return node.text ?? "";
  return (node.content ?? []).map(collectPlainText).join("");
}

function countImages(node: PMNode): number {
  let count = node.type === "image" ? 1 : 0;
  for (const child of node.content ?? []) count += countImages(child);
  return count;
}

function mapAlign(a: string | undefined) {
  switch (a) {
    case "center":
      return AlignmentType.CENTER;
    case "right":
      return AlignmentType.RIGHT;
    case "justify":
      return AlignmentType.JUSTIFIED;
    case "left":
    default:
      return undefined;
  }
}

function mapHeadingLevel(level: number) {
  switch (level) {
    case 1:
      return HeadingLevel.HEADING_1;
    case 2:
      return HeadingLevel.HEADING_2;
    case 3:
      return HeadingLevel.HEADING_3;
    case 4:
      return HeadingLevel.HEADING_4;
    case 5:
      return HeadingLevel.HEADING_5;
    default:
      return HeadingLevel.HEADING_6;
  }
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function safeFileName(s: string): string {
  const trimmed = (s || "Untitled").trim();
  return trimmed
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80);
}
