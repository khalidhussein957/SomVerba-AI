"use node";

import { v } from "convex/values";
import mammoth from "mammoth";
import { action } from "./_generated/server";

/**
 * DOCX import. Client uploads a .docx to Convex storage, then calls
 * this action with the resulting storageId. We run mammoth to
 * produce HTML, translate that HTML into a Tiptap-compatible
 * ProseMirror JSON tree, and hand it back so the client can drop it
 * into the editor via `editor.commands.setContent(json)`.
 *
 * Kept intentionally small — the goal is a *useful* import, not a
 * pixel-perfect one. Anything we can't map (comments, tracked
 * changes, headers/footers, complex styles) is dropped. The client
 * surfaces a "some formatting may be lost" hint to set expectations.
 *
 * Return payload includes:
 *   json        — the ProseMirror content JSON
 *   title       — the extracted title (from the first heading, if any)
 *   warnings    — mammoth's own conversion warnings + our own drops
 */

const MAX_DOCX_BYTES = 8 * 1024 * 1024;

export const run = action({
  args: {
    storageId: v.id("_storage"),
  },
  returns: v.object({
    json: v.string(),
    title: v.string(),
    warnings: v.array(v.string()),
  }),
  handler: async (
    ctx,
    { storageId },
  ): Promise<{ json: string; title: string; warnings: string[] }> => {
    const blob = await ctx.storage.get(storageId);
    if (blob === null) throw new Error("Uploaded file is missing.");
    if (blob.size > MAX_DOCX_BYTES) {
      throw new Error(
        `File is too large for import (${(blob.size / 1024 / 1024).toFixed(1)} MB, max ${MAX_DOCX_BYTES / 1024 / 1024} MB).`,
      );
    }

    const buffer = Buffer.from(await blob.arrayBuffer());
    const conversion = await mammoth.convertToHtml({ buffer });
    const html = conversion.value;
    const mammothWarnings = conversion.messages
      .filter((m) => m.type === "warning")
      .map((m) => m.message);

    // Convex actions run in Node — no DOMParser. Use a tiny hand-
    // rolled HTML parser that covers the subset mammoth emits:
    // paragraphs, headings, lists (ul/ol/li), tables, inline marks
    // (strong/em/u/s/a/code), br. Anything else becomes plain text.
    const nodes = parseHtml(html);

    // Extract a title from the first heading, if any, for the
    // "Document" record.
    const title = findFirstHeadingText(nodes) ?? "Imported document";

    const doc = { type: "doc", content: nodes.length > 0 ? nodes : [{ type: "paragraph" }] };
    return {
      json: JSON.stringify(doc),
      title,
      warnings: mammothWarnings,
    };
  },
});

// ─── ProseMirror JSON types (subset) ──────────────────────────────

type PMNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
};

// ─── Tiny HTML → PM JSON translator ───────────────────────────────

const BLOCK_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "blockquote",
  "pre",
  "hr",
]);

const INLINE_MARK_TAGS: Record<string, string> = {
  strong: "bold",
  b: "bold",
  em: "italic",
  i: "italic",
  u: "underline",
  s: "strike",
  strike: "strike",
  del: "strike",
  code: "code",
  a: "link",
};

type ParsedElement = {
  tag: string;
  attrs: Record<string, string>;
  children: ParsedNode[];
};

type ParsedText = { text: string };

type ParsedNode = ParsedElement | ParsedText;

function parseHtml(html: string): PMNode[] {
  const tokens = tokenize(html);
  const roots = buildTree(tokens);
  return roots.flatMap((r) => nodeToPm(r, []));
}

function isElement(n: ParsedNode): n is ParsedElement {
  return (n as ParsedElement).tag !== undefined;
}

// ── Tokenizer ──

type Token =
  | { kind: "open"; tag: string; attrs: Record<string, string>; selfClosing: boolean }
  | { kind: "close"; tag: string }
  | { kind: "text"; text: string };

function tokenize(html: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < html.length) {
    if (html[i] === "<") {
      const end = html.indexOf(">", i);
      if (end === -1) break;
      const raw = html.slice(i + 1, end);
      i = end + 1;
      if (raw.startsWith("!--")) {
        // comment; skip
        continue;
      }
      if (raw.startsWith("/")) {
        out.push({ kind: "close", tag: raw.slice(1).trim().toLowerCase() });
        continue;
      }
      const selfClosing = raw.endsWith("/");
      const body = selfClosing ? raw.slice(0, -1).trim() : raw.trim();
      const spaceIdx = body.search(/\s/);
      const tag = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toLowerCase();
      const attrs = spaceIdx === -1 ? {} : parseAttrs(body.slice(spaceIdx + 1));
      out.push({ kind: "open", tag, attrs, selfClosing });
    } else {
      const next = html.indexOf("<", i);
      const chunk = html.slice(i, next === -1 ? html.length : next);
      i = next === -1 ? html.length : next;
      if (chunk.length > 0) {
        out.push({ kind: "text", text: decodeEntities(chunk) });
      }
    }
  }
  return out;
}

function parseAttrs(s: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const rx = /([\w-:]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(s)) !== null) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

// ── Tree builder ──

const VOID_TAGS = new Set(["br", "hr", "img"]);

function buildTree(tokens: Token[]): ParsedNode[] {
  const stack: ParsedElement[] = [];
  const roots: ParsedNode[] = [];
  const push = (node: ParsedNode) => {
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1].children.push(node);
  };
  for (const t of tokens) {
    if (t.kind === "text") {
      if (t.text.trim().length === 0 && stack.length === 0) continue;
      push({ text: t.text });
    } else if (t.kind === "open") {
      const el: ParsedElement = {
        tag: t.tag,
        attrs: t.attrs,
        children: [],
      };
      push(el);
      if (!t.selfClosing && !VOID_TAGS.has(t.tag)) {
        stack.push(el);
      }
    } else {
      // close
      // pop until we find a matching tag
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === t.tag) {
          stack.length = i;
          break;
        }
      }
    }
  }
  return roots;
}

// ── Translator ──

function nodeToPm(node: ParsedNode, marks: PMNode["marks"] = []): PMNode[] {
  if (!isElement(node)) {
    if (!node.text) return [];
    return [{ type: "text", text: node.text, marks: marks && marks.length > 0 ? marks : undefined }];
  }
  switch (node.tag) {
    case "p":
      return [{ type: "paragraph", content: childrenAsInline(node, marks) }];
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      const level = Number(node.tag.slice(1));
      return [
        {
          type: "heading",
          attrs: { level },
          content: childrenAsInline(node, marks),
        },
      ];
    }
    case "ul":
      return [{ type: "bulletList", content: listChildren(node) }];
    case "ol":
      return [{ type: "orderedList", content: listChildren(node) }];
    case "li":
      return [
        {
          type: "listItem",
          content: liChildren(node),
        },
      ];
    case "blockquote":
      return [
        {
          type: "blockquote",
          content: node.children.flatMap((c) => nodeToPm(c, marks)),
        },
      ];
    case "pre": {
      const text = collectText(node);
      return [
        {
          type: "codeBlock",
          content: text ? [{ type: "text", text }] : [],
        },
      ];
    }
    case "hr":
      return [{ type: "horizontalRule" }];
    case "br":
      return [{ type: "hardBreak" }];
    case "table":
      return [
        {
          type: "table",
          content: extractRows(node),
        },
      ];
    case "img": {
      const src = node.attrs.src;
      if (!src) return [];
      return [
        {
          type: "image",
          attrs: {
            src,
            alt: node.attrs.alt ?? null,
          },
        },
      ];
    }
    default: {
      // Inline mark? Wrap children and push mark down.
      const markType = INLINE_MARK_TAGS[node.tag];
      if (markType) {
        const nextMarks = [
          ...(marks ?? []),
          markType === "link"
            ? { type: "link", attrs: { href: node.attrs.href ?? "" } }
            : { type: markType },
        ];
        return node.children.flatMap((c) => nodeToPm(c, nextMarks));
      }
      // Anything else (span, div, section, etc.) — flatten.
      return node.children.flatMap((c) => nodeToPm(c, marks));
    }
  }
}

function childrenAsInline(
  el: ParsedElement,
  marks: PMNode["marks"] = [],
): PMNode[] {
  return el.children.flatMap((c) => nodeToPm(c, marks));
}

function listChildren(el: ParsedElement): PMNode[] {
  return el.children.flatMap((c) => (isElement(c) && c.tag === "li" ? nodeToPm(c) : []));
}

function liChildren(el: ParsedElement): PMNode[] {
  // Ensure list items always contain block children — wrap any bare
  // inline text into a paragraph so Tiptap accepts the tree.
  const out: PMNode[] = [];
  const pending: PMNode[] = [];
  const flushPending = () => {
    if (pending.length === 0) return;
    out.push({ type: "paragraph", content: pending.splice(0) });
  };
  for (const child of el.children) {
    if (isElement(child) && BLOCK_TAGS.has(child.tag)) {
      flushPending();
      out.push(...nodeToPm(child));
    } else {
      pending.push(...nodeToPm(child));
    }
  }
  flushPending();
  if (out.length === 0) out.push({ type: "paragraph" });
  return out;
}

function extractRows(el: ParsedElement): PMNode[] {
  const rows: PMNode[] = [];
  const visit = (n: ParsedNode) => {
    if (!isElement(n)) return;
    if (n.tag === "tr") {
      const cells: PMNode[] = [];
      for (const cellNode of n.children) {
        if (
          isElement(cellNode) &&
          (cellNode.tag === "td" || cellNode.tag === "th")
        ) {
          cells.push({
            type: cellNode.tag === "th" ? "tableHeader" : "tableCell",
            attrs: {
              colspan: cellNode.attrs.colspan ? Number(cellNode.attrs.colspan) : 1,
              rowspan: cellNode.attrs.rowspan ? Number(cellNode.attrs.rowspan) : 1,
            },
            content:
              cellNode.children.length > 0
                ? cellNode.children.flatMap((c) => nodeToPm(c))
                : [{ type: "paragraph" }],
          });
        }
      }
      if (cells.length > 0) rows.push({ type: "tableRow", content: cells });
      return;
    }
    n.children.forEach(visit);
  };
  el.children.forEach(visit);
  return rows;
}

function collectText(node: ParsedNode): string {
  if (!isElement(node)) return node.text ?? "";
  return node.children.map(collectText).join("");
}

function findFirstHeadingText(nodes: PMNode[]): string | null {
  for (const n of nodes) {
    if (n.type === "heading") {
      const text = pmText(n);
      if (text.trim()) return text.trim();
    }
  }
  return null;
}

function pmText(node: PMNode): string {
  if (node.type === "text") return node.text ?? "";
  return (node.content ?? []).map(pmText).join("");
}
