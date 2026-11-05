import {
  AlignmentType,
  Bookmark,
  Document,
  ExternalHyperlink,
  InternalHyperlink,
  FootnoteReferenceRun,
  Header,
  Footer,
  ImageRun,
  PageOrientation,
  type ParagraphChild,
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


export type DocxImage = {bytes: Uint8Array; type: "png" | "jpg"};
export type DocxExportOptions = {resolveImage?: (src: string) => Promise<DocxImage | null>};
export async function exportDocxDocument(doc:{title:string;contentJson:string}, options: DocxExportOptions = {}) {
    let json: PMNode;
    try {
      json = JSON.parse(doc.contentJson) as PMNode;
    } catch {
      throw new Error("The document content could not be read. Reload the document before exporting.");
    }
    if (!json || json.type !== "doc" || !Array.isArray(json.content)) throw new Error("The document content is invalid.");
    const warnings = new Set<string>();
    const images = new Map<string, DocxImage>();
    const attemptedImages = new Set<string>();
    const footnotes = new Map<string, {id: number; node: PMNode}>();
    const referencedFootnotes = new Set([...walkNodes(json)].filter(node => node.type === "footnote").map(node => String(node.attrs?.refId)));
    const orderedLists = new Map<PMNode, string>();
    let imageBytes = 0;
    for (const node of walkNodes(json)) {
      if (node.type === "image" && typeof node.attrs?.src === "string" && !attemptedImages.has(node.attrs.src)) {
        attemptedImages.add(node.attrs.src);
        const image = await options.resolveImage?.(node.attrs.src);
        if (image) {
          imageBytes += image.bytes.byteLength;
          if (imageBytes > MAX_DOCX_BYTES) throw new Error("Images exceed the 8 MB Word export limit. Reduce their size before exporting.");
          images.set(node.attrs.src, image);
        }
      }
      if (node.type === "footnoteItem" && typeof node.attrs?.refId === "string" && referencedFootnotes.has(node.attrs.refId) && !footnotes.has(node.attrs.refId)) footnotes.set(node.attrs.refId, {id: footnotes.size + 1, node});
      if (node.type === "orderedList") orderedLists.set(node, `sv-ol-${orderedLists.size}`);
      if (node.type === "orderedList" && node.attrs?.listStyle && node.attrs.listStyle !== "1") warnings.add("Custom list-marker styles use standard Word numbering; review their appearance after export.");
      if (Array.isArray(node.attrs?.colwidth) && node.attrs.colwidth.some(value => typeof value === "number" && value > 0)) warnings.add("Custom table column widths use Word's automatic sizing; review table layout after export.");
      if (node.marks?.some(mark => mark.type === "highlight" && mark.attrs?.color && !["yellow", "#ffff00"].includes(String(mark.attrs.color).toLowerCase()))) warnings.add("Custom highlight colors use yellow in Word; review highlighted text after export.");
      if (node.marks?.some(mark => mark.type === "textStyle" && mark.attrs?.letterSpacing && mark.attrs.letterSpacing !== "normal" && Number.parseFloat(String(mark.attrs.letterSpacing)) !== 0)) warnings.add("Custom letter spacing uses Word's default spacing.");
      if (node.marks?.some(mark => ["comment", "claim"].includes(mark.type))) warnings.add("Discussion threads and claim metadata stay in SomVerba; their document text is exported.");
    }
    const paper = pageMeasurements(json);
    const ctx: Ctx = {listLevel: 0, images, footnotes, warnings, orderedLists, imageMaxWidth: (paper.width - 2 * paper.margin) / 15};
    const body = renderDoc(json, ctx).map(section => ({...section, ...pageLayout(json, section)}));
    const imageCount = [...walkNodes(json)].filter(node => node.type === "image" && !images.has(String(node.attrs?.src ?? ""))).length;
    if (imageCount) warnings.add(`${imageCount} image(s) could not be embedded; descriptive placeholders remain in the document.`);
    if (json.attrs?.watermark) warnings.add("The page watermark is not included in the Word export.");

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
      footnotes: Object.fromEntries([...footnotes.values()].map(({id, node}) => [String(id), {children: [new Paragraph({children: paragraphRuns(node, false, ctx)})]}])),
      numbering: {
        config: [...orderedLists].map(([node, reference]) => ({
            reference,
            levels: [
              numberingLevel(0, LevelFormat.DECIMAL, "%1."),
              numberingLevel(1, LevelFormat.LOWER_LETTER, "%2."),
              numberingLevel(2, LevelFormat.LOWER_ROMAN, "%3."),
              numberingLevel(3, LevelFormat.DECIMAL, "%4."),
              numberingLevel(4, LevelFormat.LOWER_LETTER, "%5."),
              numberingLevel(5, LevelFormat.LOWER_ROMAN, "%6."),
            ].map(level => ({...level,start: typeof node.attrs?.start === "number" && Number.isSafeInteger(node.attrs.start) && node.attrs.start > 0 ? node.attrs.start : 1})),
          })),
      },
      sections: body,
    });

    const buffer = await Packer.toBuffer(dx);
    if (buffer.byteLength > MAX_DOCX_BYTES) {
      throw new Error(
        `Exported DOCX is ${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB, above the ${(MAX_DOCX_BYTES / 1024 / 1024).toFixed(0)} MB inline limit. Split the document or reduce embedded image sizes.`,
      );
    }
    const base64 = buffer.toString("base64");
    const fileName = `${safeFileName(doc.title)}.docx`;
    return { fileName, base64, imageCount, warnings: [...warnings] };
}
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
function renderDoc(root: PMNode, ctx: Ctx): DocxSection[] {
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
        renderBlock(c, ctx),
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
    for (const emitted of renderBlock(child, ctx)) {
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
  images?: Map<string, DocxImage>;
  footnotes?: Map<string, {id: number; node: PMNode}>;
  warnings?: Set<string>;
  orderedLists?: Map<PMNode, string>;
  imageMaxWidth?: number;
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
      const src = String(node.attrs?.src ?? ""), alt = String(node.attrs?.alt ?? "image");
      const image = ctx.images?.get(src);
      const children: ParagraphChild[] = image ? [new ImageRun({type: image.type, data: image.bytes, transformation: imageDimensions(image, node, ctx.imageMaxWidth), altText: {title: alt, description: alt, name: alt}})] : [new TextRun({text: `[Image: ${alt}]`, italics: true})];
      return [new Paragraph({indent: indentFromCtx(ctx), children}), ...(node.attrs?.caption ? [new Paragraph({children: [new TextRun({text: String(node.attrs.caption), italics: true})]})] : [])];
    }
    case "footnoteList": {
      // The editor deliberately retains notes after their body reference is deleted.
      // Native Word footnotes without a reference are invisible, so keep those notes in the body.
      const orphaned = (node.content ?? []).filter(item => ctx.footnotes?.get(String(item.attrs?.refId))?.node !== item);
      if (orphaned.length) ctx.warnings?.add("Unreferenced footnotes were preserved as ordinary text at the end of the document.");
      return orphaned.map(item => new Paragraph({children: paragraphRuns(item, false, ctx)}));
    }
    case "mathBlock":
      ctx.warnings?.add("Equations are exported as editable LaTeX text, not Word equation objects.");
      return [new Paragraph({children: [new TextRun({text: String(node.attrs?.expr ?? node.attrs?.latex ?? node.attrs?.expression ?? ""), font: "Consolas"})]})];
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
    let firstParagraph = true;
    for (const child of item.content ?? []) {
      if (child.type === "paragraph") {
        out.push(
          new Paragraph({
            children: paragraphRuns(child, false, ctx),
            indent: indentFromCtx(ctx),
            numbering:
              kind === "number" && firstParagraph
                ? { reference: ctx.orderedLists?.get(node) ?? "sv-ol", level }
                : undefined,
            bullet: kind === "bullet" && firstParagraph ? { level } : undefined,
          }),
        );
        firstParagraph = false;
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
            children: [new TextRun({ text: prefix }), ...paragraphRuns(c, false, ctx)],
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
  const hanging = cssTwips(node.attrs?.hangingIndent);
  const line = Number(node.attrs?.lineHeight);
  return new Paragraph({
    heading: extra.headingLevel,
    alignment: align,
    indent: hanging ? {left: (ctx.indentLeft ?? 0) + hanging, hanging} : indentFromCtx(ctx),
    spacing: {before: cssTwips(node.attrs?.spaceBefore), after: cssTwips(node.attrs?.spaceAfter), line: Number.isFinite(line) && line > 0 ? Math.round(line * 240) : undefined},
    children: paragraphRuns(node, false, ctx),
  });
}

function indentFromCtx(ctx: Ctx): { left: number } | undefined {
  if (!ctx.indentLeft) return undefined;
  return { left: ctx.indentLeft };
}

function paragraphRuns(node: PMNode, forceBold = false, ctx: Ctx = {listLevel: 0}): ParagraphChild[] {
  const runs: ParagraphChild[] = [];
  for (const child of node.content ?? []) {
    runs.push(...inlineRuns(child, forceBold, ctx));
  }
  if (runs.length === 0) runs.push(new TextRun({ text: "", bold: forceBold }));
  return runs;
}

function inlineRuns(node: PMNode, forceBold = false, ctx: Ctx = {listLevel: 0}): ParagraphChild[] {
  if (node.type === "mention") return [new TextRun(`@${String(node.attrs?.name ?? "User")}`)];
  if (node.type === "footnote") {
    const note = ctx.footnotes?.get(String(node.attrs?.refId));
    if (note) return [new FootnoteReferenceRun(note.id)];
    ctx.warnings?.add("A footnote reference has no matching note; check it before sharing.");
    return [new TextRun("[Missing footnote]")];
  }
  if (node.type === "mathInline") {
    ctx.warnings?.add("Equations are exported as editable LaTeX text, not Word equation objects.");
    return [new TextRun({text: String(node.attrs?.expr ?? node.attrs?.latex ?? node.attrs?.expression ?? ""), font: "Consolas"})];
  }
  if (node.type === "bookmark") return [new Bookmark({id: String(node.attrs?.name ?? "bookmark"), children: []})];
  if (node.type === "crossReference") return [new InternalHyperlink({anchor: String(node.attrs?.name ?? "bookmark"), children: [new TextRun(String(node.attrs?.name ?? "Reference"))]})];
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
  const href = node.marks?.find(mark => mark.type === "link")?.attrs?.href;
  if (typeof href === "string" && /^(https?:\/\/|mailto:)/i.test(href)) return [new ExternalHyperlink({link: href, children: [run]})];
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
          return [new Paragraph({ children: paragraphRuns(c, true, ctx) })];
        }
        return renderBlock(c, ctx);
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
  const trimmed = s?.trim() || "Untitled";
  return trimmed
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80);
}

function* walkNodes(node: PMNode): Generator<PMNode> {
  yield node;
  for (const child of node.content ?? []) yield* walkNodes(child);
}
function pageMeasurements(root: PMNode) {
  const sizes: Record<string, [number, number]> = {Letter: [12240,15840], A4: [11906,16838], Legal: [12240,20160], A5: [8391,11906]};
  const [width,height] = sizes[String(root.attrs?.paperSize)] ?? sizes.Letter;
  const margin = root.attrs?.margin === "narrow" ? 720 : root.attrs?.margin === "wide" ? 2160 : 1440;
  return {width: root.attrs?.orientation === "landscape" ? height : width,height: root.attrs?.orientation === "landscape" ? width : height,margin};
}
function pageLayout(root: PMNode, section: DocxSection): Partial<DocxSection> {
  // docx swaps the supplied portrait dimensions itself for landscape.
  const sizes: Record<string, [number, number]> = {Letter: [12240,15840], A4: [11906,16838], Legal: [12240,20160], A5: [8391,11906]};
  const [width,height] = sizes[String(root.attrs?.paperSize)] ?? sizes.Letter;
  const {margin} = pageMeasurements(root);
  return {
    properties: {...section.properties, page: {size: {width,height,orientation: root.attrs?.orientation === "landscape" ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT}, margin: {top: margin,bottom: margin,left: margin,right: margin}}},
    headers: root.attrs?.headerText ? {default: new Header({children: [new Paragraph(String(root.attrs.headerText))]})} : undefined,
    footers: root.attrs?.footerText ? {default: new Footer({children: [new Paragraph(String(root.attrs.footerText))]})} : undefined,
  };
}
function imageDimensions(image: DocxImage, node: PMNode, maxWidth = 576) {
  const bytes = Buffer.from(image.bytes);
  let width = 480, height = 320;
  if (image.type === "png" && bytes.length >= 24) {width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);}
  else if (image.type === "jpg") {
    for (let offset = 2; offset + 9 < bytes.length;) {
      if (bytes[offset] !== 255) break;
      const marker = bytes[offset + 1], length = bytes.readUInt16BE(offset + 2);
      if ([192,193,194].includes(marker)) {height = bytes.readUInt16BE(offset + 5);width = bytes.readUInt16BE(offset + 7);break;}
      if (length < 2) break;offset += length + 2;
    }
  }
  if (!width || !height) {width = 480;height = 320;}
  const requested = Number(node.attrs?.width);
  const scale = Math.min(1, (Number.isFinite(requested) && requested > 0 ? requested : maxWidth) / width, maxWidth / width, 768 / height);
  return {width: Math.max(1, Math.round(width * scale)),height: Math.max(1, Math.round(height * scale))};
}
function cssTwips(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(\d+(?:\.\d+)?)(px|pt|in|cm|mm)$/.exec(value.trim());
  if (!match) return undefined;
  const factors: Record<string, number> = {px:15,pt:20,in:1440,cm:1440/2.54,mm:1440/25.4};
  return Math.round(Number(match[1]) * factors[match[2]]);
}
