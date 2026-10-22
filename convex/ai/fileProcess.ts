"use node";

import mammoth from "mammoth";
// pdf-parse v2 pulls in pdfjs-dist which requires DOMMatrix + canvas
// polyfills that aren't available in Convex's Node runtime.
//
// pdf-parse v1 is the older text-only extractor and works cleanly,
// but its `index.js` entry point runs a test that reads a bundled
// PDF at load time (`./test/data/05-versions-space.pdf`) — which
// throws ENOENT in Convex. Import the library body directly from
// `pdf-parse/lib/pdf-parse.js` to skip the test entrypoint.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse = require("pdf-parse/lib/pdf-parse.js") as (
  buffer: Buffer,
) => Promise<{ text: string }>;
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";

/**
 * File extraction pipeline. Scheduled from `files.saveUpload` right
 * after a successful upload. Runs in Node so pdf-parse + mammoth
 * (both Buffer-based) work; keeps the mutation surface pure.
 *
 * The action is idempotent-ish: if it fails partway through, the file
 * row is left in `failed` state with an errorMessage, and the caller
 * can trigger a retry via `files.retryProcessing` (not shipped here —
 * for MVP, users delete + re-upload). No researchSources are written
 * unless extraction fully succeeds.
 */

// Cap on per-chunk size — matches researchSources.content's soft cap.
// A single 8KB row keeps the AI context builder's math predictable.
const CHUNK_CHARS = 8000;

export const processFileById = internalAction({
  args: { fileId: v.id("files") },
  returns: v.null(),
  handler: async (ctx, { fileId }) => {
    // Load file metadata + mark as processing so the UI shows progress
    // while we're extracting.
    const meta = await ctx.runQuery(internal.files.getFileForProcessing, {
      fileId,
    });
    if (meta === null) return null;
    if (!(await ctx.runMutation(internal.files.markProcessing, { fileId }))) {
      return null;
    }

    try {
      const url = await ctx.storage.getUrl(meta.storageId);
      if (url === null) {
        throw new Error("Storage blob missing");
      }
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Fetch failed with status ${response.status}`);
      }
      const buffer = Buffer.from(await response.arrayBuffer());

      // Magic-byte validation: a client can spoof `contentType` in
      // saveUpload, so before we hand the bytes to pdf-parse or
      // mammoth we sniff the first few bytes. Both formats have
      // stable magic numbers.
      const actualType = detectFileType(buffer);
      if (actualType === null) {
        throw new Error(
          `File is not a valid ${meta.contentType.includes("pdf") ? "PDF" : "DOCX"} (magic bytes don't match)`,
        );
      }
      if (actualType !== meta.contentType) {
        throw new Error(
          `Content type mismatch: uploaded as ${meta.contentType} but file is ${actualType}`,
        );
      }

      let extracted: string;
      if (meta.contentType === "application/pdf") {
        // pdf-parse v1: default export is `(buffer) => Promise<{text}>`.
        const result = await pdfParse(buffer);
        extracted = result.text;
      } else if (
        meta.contentType ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      ) {
        const result = await mammoth.extractRawText({ buffer });
        extracted = result.value;
      } else {
        throw new Error(`Unsupported content type: ${meta.contentType}`);
      }

      const cleaned = normalizeWhitespace(extracted);
      if (cleaned.length === 0) {
        // Not an error strictly, but store zero sources with a note so
        // the UI shows "no extractable text" instead of "processing".
        await ctx.runMutation(internal.files.markProcessed, {
          fileId,
          extractedChars: 0,
          sourceCount: 0,
        });
        return null;
      }

      const chunks = chunkText(cleaned, CHUNK_CHARS);
      const sourceCount = await ctx.runMutation(
        internal.files.insertExtractedSources,
        {
          fileId,
          workspaceId: meta.workspaceId,
          userId: meta.userId,
          title: stripExtension(meta.name),
          chunks,
        },
      );
      await ctx.runMutation(internal.files.markProcessed, {
        fileId,
        extractedChars: cleaned.length,
        sourceCount,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await ctx.runMutation(internal.files.markFailed, {
        fileId,
        errorMessage: message,
      });
    }
    return null;
  },
});

// ─── Helpers ────────────────────────────────────────────────────────

/**
 * Collapse whitespace + control characters that PDF extraction tends
 * to litter across the text. Preserves paragraph boundaries (double
 * newlines) since the AI context builder uses those as chunk hints.
 *
 * Uses \uXXXX escapes so the source file itself doesn't have to
 * contain zero-width or BOM characters (which can be stripped or
 * mangled by editors / CI systems).
 */
function normalizeWhitespace(raw: string): string {
  return (
    raw
      // Zero-width space (U+200B), ZWNJ (U+200C), ZWJ (U+200D),
      // BOM (U+FEFF), soft hyphen (U+00AD). PDFs love to sprinkle
      // these in the extracted stream.
      .replace(/[​-‍﻿­]/g, "")
      // Collapse runs of 3+ newlines to a double newline. Preserves
      // paragraph breaks without leaving giant gaps.
      .replace(/\n{3,}/g, "\n\n")
      // Trim trailing whitespace on every line.
      .replace(/[ \t]+\n/g, "\n")
      .trim()
  );
}

/**
 * Sniff the leading bytes of a file to identify its true type,
 * ignoring the client-supplied Content-Type. Returns the matched
 * MIME type or null if the file doesn't look like a format we
 * support. Only handles the two extension types we accept — PDF
 * and DOCX — since those are the whitelisted contentType values
 * that reach this action.
 */
function detectFileType(buffer: Buffer): string | null {
  if (buffer.length < 4) return null;
  // PDF: starts with "%PDF-"
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46
  ) {
    return "application/pdf";
  }
  // DOCX: it's a ZIP container starting with "PK\x03\x04". Content
  // sniffing beyond the ZIP magic requires inspecting the archive's
  // [Content_Types].xml, which is heavier than we need — the ZIP
  // check plus the .docx extension on client side is good enough
  // that a hand-crafted decoy would have to be a valid DOCX archive
  // anyway.
  if (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  return null;
}

/**
 * Split text into chunks of at most `maxChars`. Prefers to break on
 * paragraph boundaries; falls back to sentence-ish breaks (`. `);
 * finally hard-cuts if a single sentence is longer than the cap.
 */
function chunkText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const remaining = text.length - cursor;
    if (remaining <= maxChars) {
      chunks.push(text.slice(cursor).trim());
      break;
    }
    // Look for the last paragraph break within the window.
    const window = text.slice(cursor, cursor + maxChars);
    let breakAt = window.lastIndexOf("\n\n");
    if (breakAt < maxChars * 0.5) {
      // Not enough paragraph — try a sentence boundary.
      const sentence = window.lastIndexOf(". ");
      if (sentence > maxChars * 0.5) breakAt = sentence + 2;
      else breakAt = maxChars; // hard cut
    }
    chunks.push(text.slice(cursor, cursor + breakAt).trim());
    cursor += breakAt;
  }
  return chunks.filter((c) => c.length > 0);
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return name;
  return name.slice(0, dot);
}
