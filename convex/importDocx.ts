"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import mammoth from "mammoth";
import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import { rateLimiter } from "./rateLimiter";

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
    // Auth + ownership gate BEFORE the try/finally below, so a rejected
    // storageId is never read or deleted.
    await ctx.runMutation(internal.importDocxUpload.claimImportUpload, {
      storageId,
    });
    // Read + validate + always clean up. Mammoth's ZIP inflater will
    // OOM on truly malicious inputs, so we sniff the magic bytes AND
    // enforce the size cap BEFORE handing the buffer over. And we
    // always delete the uploaded blob after the action returns — the
    // import flow is one-shot, so leaving the .docx behind in
    // storage is pure waste.
    try {
      const blob = await ctx.storage.get(storageId);
      if (blob === null) throw new ConvexError("Uploaded file is missing.");
      if (blob.size > MAX_DOCX_BYTES) {
        throw new ConvexError(
          `File is too large for import (${(blob.size / 1024 / 1024).toFixed(1)} MB, max ${MAX_DOCX_BYTES / 1024 / 1024} MB).`,
        );
      }
      const { json, title, warnings } = await convertDocxBuffer(
        Buffer.from(await blob.arrayBuffer()),
      );
      return { json, title: title ?? "Imported document", warnings };
    } finally {
      // Best-effort cleanup — never let a delete failure mask the
      // real result (the doc content is what the user cares about).
      await ctx.storage.delete(storageId).catch((err) => {
        console.error(
          "importDocx: failed to clean up uploaded blob after import",
          err,
        );
      });
    }
  },
});

/**
 * Import a Google Doc shared "Anyone with the link" by pulling its
 * .docx export. SSRF-safe: only the doc id is taken from the user;
 * the export URL is built here, and every redirect hop must stay on
 * docs.google.com / *.googleusercontent.com. No OAuth — a private doc
 * answers with a sign-in page, which we report as "not shared".
 */
const GOOGLE_DOC_URL =
  /^https:\/\/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]{20,})(?:[/?#]|$)/;
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const NOT_SHARED =
  'That Google Doc isn\'t public. In Google Docs, click Share → General access → "Anyone with the link", then try again.';

export const fromGoogleDocs = action({
  args: { url: v.string() },
  returns: v.object({
    json: v.string(),
    title: v.string(),
    warnings: v.array(v.string()),
  }),
  handler: async (
    ctx,
    { url },
  ): Promise<{ json: string; title: string; warnings: string[] }> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const id = GOOGLE_DOC_URL.exec(url.trim())?.[1];
    if (!id) {
      throw new ConvexError(
        "That isn't a Google Docs link. Paste a link like https://docs.google.com/document/d/…",
      );
    }
    await rateLimiter.limit(ctx, "fileUpload", { key: userId, throws: true });

    const signal = AbortSignal.timeout(20_000);
    let next = `https://docs.google.com/document/d/${id}/export?format=docx`;
    let res: Response | undefined;
    for (let hop = 0; hop < 5; hop++) {
      res = await fetch(next, { redirect: "manual", signal }).catch(() => {
        throw new ConvexError("Couldn't reach Google Docs. Try again.");
      });
      const location = res.headers.get("location");
      if (res.status < 300 || res.status >= 400 || !location) break;
      const target = new URL(location, next);
      if (target.hostname === "accounts.google.com") {
        throw new ConvexError(NOT_SHARED);
      }
      if (
        target.protocol !== "https:" ||
        target.port !== "" ||
        (target.hostname !== "docs.google.com" &&
          !target.hostname.endsWith(".googleusercontent.com"))
      ) {
        throw new ConvexError("Google Docs redirected somewhere unexpected.");
      }
      next = target.href;
      res = undefined;
    }
    if (!res) throw new ConvexError("Too many redirects from Google Docs.");
    if (res.status === 404) {
      throw new ConvexError("Google Doc not found. Check the link.");
    }
    if (res.status === 401 || res.status === 403) {
      throw new ConvexError(NOT_SHARED);
    }
    if (!res.ok) {
      throw new ConvexError(`Google Docs export failed (${res.status}).`);
    }
    // A private doc can also answer 200 with a sign-in HTML page.
    if (!(res.headers.get("content-type") ?? "").startsWith(DOCX_MIME)) {
      throw new ConvexError(NOT_SHARED);
    }
    const tooLarge = new ConvexError(
      `Google Doc is too large for import (max ${MAX_DOCX_BYTES / 1024 / 1024} MB).`,
    );
    if (Number(res.headers.get("content-length")) > MAX_DOCX_BYTES) {
      throw tooLarge;
    }
    // Stream with a byte cap: Content-Length can be absent or wrong.
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      const reader = res.body!.getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        size += r.value.byteLength;
        if (size > MAX_DOCX_BYTES) {
          void reader.cancel();
          throw tooLarge;
        }
        chunks.push(r.value);
      }
    } catch (err) {
      if (err === tooLarge) throw err;
      throw new ConvexError("Couldn't download the Google Doc. Try again.");
    }

    const { json, title, warnings } = await convertDocxBuffer(
      Buffer.concat(chunks),
    );
    // Google names the export after the doc: filename*=UTF-8''My%20Doc.docx
    const fileName = /filename\*=UTF-8''([^;]+)/i.exec(
      res.headers.get("content-disposition") ?? "",
    )?.[1];
    let docTitle: string | undefined;
    try {
      docTitle =
        fileName && decodeURIComponent(fileName).replace(/\.docx$/i, "");
    } catch {
      // Malformed percent-encoding: fall back to the first heading.
    }
    return {
      json,
      title: docTitle || title || "Imported Google Doc",
      warnings,
    };
  },
});

/** Validate + convert .docx bytes. Shared by the upload and Google Docs imports. */
async function convertDocxBuffer(
  buffer: Buffer,
): Promise<{ json: string; title: string | null; warnings: string[] }> {
  // DOCX is a ZIP; the first four bytes are always `PK\x03\x04`
  // (or `PK\x05\x06` for empty archives, `PK\x07\x08` for spanned
  // archives — neither should appear here). Anything else means
  // the caller sent a mis-labelled file and we refuse before
  // mammoth's inflater tries to allocate.
  if (
    buffer.length < 4 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    throw new ConvexError("File isn't a valid .docx (missing ZIP signature).");
  }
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
  const title = findFirstHeadingText(nodes);

  const doc = {
    type: "doc",
    content: nodes.length > 0 ? nodes : [{ type: "paragraph" }],
  };
  return {
    json: JSON.stringify(doc),
    title,
    warnings: mammothWarnings,
  };
}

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
  | {
      kind: "open";
      tag: string;
      attrs: Record<string, string>;
      selfClosing: boolean;
    }
  | { kind: "close"; tag: string }
  | { kind: "text"; text: string };

// Tags whose contents are not HTML — we skip to the matching close
// so <script>window.foo</script> in a copy-pasted DOCX doesn't leak
// its body into the imported doc as literal text.
const RAW_TEXT_TAGS = new Set(["script", "style"]);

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
      const tag = (
        spaceIdx === -1 ? body : body.slice(0, spaceIdx)
      ).toLowerCase();
      const attrs = spaceIdx === -1 ? {} : parseAttrs(body.slice(spaceIdx + 1));
      out.push({ kind: "open", tag, attrs, selfClosing });
      // Raw-text elements swallow their content until the matching
      // close tag. We seek forward and drop everything in between.
      if (!selfClosing && RAW_TEXT_TAGS.has(tag)) {
        const closeIdx = html.toLowerCase().indexOf(`</${tag}>`, i);
        if (closeIdx === -1) {
          i = html.length;
        } else {
          i = closeIdx + `</${tag}>`.length;
          out.push({ kind: "close", tag });
        }
      }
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
  // Require quoted values or a strict unquoted subset — refuse
  // characters like `>` that would let a malformed attribute close
  // the tag from the inside. Booleans (no `=`) still match.
  const rx =
    /([\w-:]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w\-.\/#%@:?&=+]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(s)) !== null) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

// Named entities mammoth actually emits, plus numeric refs. Anything
// outside this list falls through unchanged rather than corrupting
// the input.
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  copy: "©",
  reg: "®",
  trade: "™",
  laquo: "«",
  raquo: "»",
  middot: "·",
  para: "¶",
  sect: "§",
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&([a-zA-Z]+);/g, (whole, name: string) => {
      return NAMED_ENTITIES[name] ?? whole;
    });
  // Standalone `&#39;` shorthand isn't in NAMED_ENTITIES; the
  // numeric branch above handles it. The old regex-based fallbacks
  // for individual entities are replaced by the table lookup.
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
    return [
      {
        type: "text",
        text: node.text,
        marks: marks && marks.length > 0 ? marks : undefined,
      },
    ];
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
  return el.children.flatMap((c) =>
    isElement(c) && c.tag === "li" ? nodeToPm(c) : [],
  );
}

function liChildren(el: ParsedElement): PMNode[] {
  return wrapAsBlocks(el);
}

/**
 * Ensure a container that must hold block children (list item, table
 * cell, blockquote body, …) does so — wrap trailing inline runs into
 * a paragraph. Without this, mammoth's common `<td>Hello</td>`
 * pattern would produce `tableCell > text`, which Tiptap rejects.
 */
function wrapAsBlocks(el: ParsedElement): PMNode[] {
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
          // Tiptap's tableCell / tableHeader schema is `block+`, so
          // a cell with bare text children (mammoth's most common
          // output — `<td>Hello</td>`) would produce a schema-invalid
          // `tableCell > text`. Wrap loose inline runs in a paragraph
          // the same way liChildren does.
          const cellContent = wrapAsBlocks(cellNode);
          cells.push({
            type: cellNode.tag === "th" ? "tableHeader" : "tableCell",
            attrs: {
              colspan: cellNode.attrs.colspan
                ? Number(cellNode.attrs.colspan)
                : 1,
              rowspan: cellNode.attrs.rowspan
                ? Number(cellNode.attrs.rowspan)
                : 1,
            },
            content:
              cellContent.length > 0 ? cellContent : [{ type: "paragraph" }],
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
