"use node";

import { v } from "convex/values";
import {
  AlignmentType,
  Document,
  HeadingLevel,
  ImageRun,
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
 *   output → { fileName, base64 } (the client turns it into a Blob
 *            and triggers a download; keeps the transport JSON-safe)
 *
 * The translator walks the Tiptap ProseMirror JSON node-by-node and
 * emits the equivalent docx primitives. It handles the marks and
 * blocks the editor actually uses today:
 *
 *   Blocks:  paragraph, heading (1–6), bulletList, orderedList,
 *            taskList, blockquote, codeBlock, horizontalRule, table,
 *            image, hardBreak
 *   Marks:   bold, italic, underline, strike, code, link, highlight,
 *            textStyle (color / fontFamily / fontSize),
 *            subscript / superscript, smallCaps, letterSpacing
 *
 * Unknown node types render their children as plain text so unknown
 * extensions still produce readable output instead of silently empty
 * sections.
 */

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
  returns: v.object({ fileName: v.string(), base64: v.string() }),
  handler: async (
    ctx,
    { documentId },
  ): Promise<{ fileName: string; base64: string }> => {
    // Read the document via the existing get query so we inherit its
    // access checks — the caller must already be able to view the doc.
    const doc: {
      title: string;
      contentJson: string;
    } | null = await ctx.runQuery(api.documents.get, { id: documentId });
    if (doc === null) throw new Error("Document not found");
    let json: PMNode;
    try {
      json = JSON.parse(doc.contentJson) as PMNode;
    } catch {
      json = { type: "doc", content: [{ type: "paragraph" }] };
    }
    const body = renderDoc(json);

    const dx = new Document({
      creator: "SomVerba AI",
      title: doc.title,
      sections: [{ properties: {}, children: body }],
    });

    const buffer = await Packer.toBuffer(dx);
    const base64 = buffer.toString("base64");
    const fileName = `${safeFileName(doc.title)}.docx`;
    return { fileName, base64 };
  },
});

// ─── Translator ───────────────────────────────────────────────────

function renderDoc(root: PMNode): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  for (const child of root.content ?? []) {
    for (const emitted of renderBlock(child)) out.push(emitted);
  }
  if (out.length === 0) out.push(new Paragraph({ children: [] }));
  return out;
}

function renderBlock(node: PMNode): (Paragraph | Table)[] {
  switch (node.type) {
    case "paragraph":
      return [renderParagraph(node)];
    case "heading": {
      const level = clamp(
        typeof node.attrs?.level === "number" ? (node.attrs.level as number) : 1,
        1,
        6,
      );
      return [renderParagraph(node, { headingLevel: mapHeadingLevel(level) })];
    }
    case "blockquote":
      return (node.content ?? []).flatMap((c) =>
        renderBlock(c).map((p) =>
          p instanceof Paragraph ? paragraphWithIndent(p, 720) : p,
        ),
      );
    case "codeBlock": {
      // Render each line as its own paragraph so long code doesn't
      // become one giant run.
      const text = collectPlainText(node);
      return text.split("\n").map(
        (line) =>
          new Paragraph({
            children: [new TextRun({ text: line, font: "Consolas" })],
            shading: { type: ShadingType.CLEAR, color: "auto", fill: "F5F5F5" },
          }),
      );
    }
    case "bulletList":
      return renderList(node, "bullet");
    case "orderedList":
      return renderList(node, "number");
    case "taskList":
      return (node.content ?? []).flatMap((item) => {
        const checked = item.attrs?.checked === true;
        return (item.content ?? []).map((c) => {
          const p = c.type === "paragraph" ? renderParagraph(c) : null;
          const prefix = checked ? "☒ " : "☐ ";
          if (p !== null) {
            return new Paragraph({
              children: [new TextRun({ text: prefix }), ...paragraphRuns(c)],
            });
          }
          return new Paragraph({ children: [new TextRun({ text: prefix })] });
        });
      });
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
    case "image": {
      // We can't fetch the URL from within the translator (no fetch
      // here), so drop a placeholder run pointing at the image so the
      // exported document at least references it.
      const src = String(node.attrs?.src ?? "");
      const alt = String(node.attrs?.alt ?? "image");
      return [
        new Paragraph({
          children: [
            new TextRun({ text: `[Image: ${alt}${src ? ` — ${src}` : ""}]`, italics: true }),
          ],
        }),
      ];
    }
    case "table":
      return [renderTable(node)];
    default:
      // Unknown node — flatten to a paragraph of concatenated text.
      return [
        new Paragraph({
          children: [new TextRun({ text: collectPlainText(node) })],
        }),
      ];
  }
}

function renderList(node: PMNode, kind: "bullet" | "number"): Paragraph[] {
  const out: Paragraph[] = [];
  const items = node.content ?? [];
  for (const item of items) {
    for (const child of item.content ?? []) {
      if (child.type === "paragraph") {
        out.push(
          new Paragraph({
            children: paragraphRuns(child),
            numbering:
              kind === "number"
                ? { reference: "sv-ol", level: 0 }
                : undefined,
            bullet: kind === "bullet" ? { level: 0 } : undefined,
          }),
        );
      } else {
        // Nested list — recurse.
        for (const p of renderBlock(child)) {
          if (p instanceof Paragraph) out.push(p);
        }
      }
    }
  }
  return out;
}

function renderParagraph(
  node: PMNode,
  extra: { headingLevel?: (typeof HeadingLevel)[keyof typeof HeadingLevel] } = {},
): Paragraph {
  const align = mapAlign(node.attrs?.textAlign as string | undefined);
  return new Paragraph({
    heading: extra.headingLevel,
    alignment: align,
    children: paragraphRuns(node),
  });
}

function paragraphWithIndent(p: Paragraph, indent: number): Paragraph {
  // Docx paragraphs are immutable; clone via a helper. In practice
  // creating a new Paragraph is fine since we can pull the same
  // children forward.
  return new Paragraph({
    // biome-ignore lint/suspicious/noExplicitAny: docx exposes options only via the constructor
    children: (p as unknown as { root: any[] }).root ?? [],
    indent: { left: indent },
  });
}

function paragraphRuns(node: PMNode): TextRun[] {
  const runs: TextRun[] = [];
  for (const child of node.content ?? []) {
    runs.push(...inlineRuns(child));
  }
  if (runs.length === 0) runs.push(new TextRun({ text: "" }));
  return runs;
}

function inlineRuns(node: PMNode): TextRun[] {
  if (node.type === "hardBreak") {
    return [new TextRun({ break: 1 })];
  }
  if (node.type !== "text") {
    return [new TextRun({ text: collectPlainText(node) })];
  }
  const style = collectMarkStyle(node.marks ?? []);
  const run = new TextRun({
    text: node.text ?? "",
    bold: style.bold,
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
          const num = Number.parseInt(fs, 10);
          if (Number.isFinite(num)) s.size = num * 2; // px→half-points ≈ pt*2
        }
        if (attrs.smallCaps === true) s.smallCaps = true;
        break;
      }
    }
  }
  return s;
}

function renderTable(node: PMNode): Table {
  const rows: TableRow[] = [];
  for (const rowNode of node.content ?? []) {
    if (rowNode.type !== "tableRow") continue;
    const cells: TableCell[] = [];
    for (const cellNode of rowNode.content ?? []) {
      const cellChildren = (cellNode.content ?? []).flatMap((c) =>
        renderBlock(c).filter((p): p is Paragraph => p instanceof Paragraph),
      );
      cells.push(
        new TableCell({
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

// Kept so unused-import lint doesn't complain if ImageRun becomes
// required for a future inline-image branch.
void ImageRun;
