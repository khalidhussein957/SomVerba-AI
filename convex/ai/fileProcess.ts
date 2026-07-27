"use node";

import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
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
    const meta = await ctx.runMutation(internal.files.getFileForProcessing, {
      fileId,
    });
    if (meta === null) return null;
    await ctx.runMutation(internal.files.markProcessing, { fileId });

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

      let extracted: string;
      if (meta.contentType === "application/pdf") {
        // pdf-parse@2 exposes a class-based API: PDFParse takes the
        // buffer, `.getText()` returns the concatenated page text.
        const parser = new PDFParse({ data: buffer });
        const result = await parser.getText();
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
 */
function normalizeWhitespace(raw: string): string {
  return raw
    // Zero-width + BOM + soft-hyphens the PDF spec loves to include.
    .replace(/[​-‍﻿­]/g, "")
    // Collapse runs of 3+ newlines to a double newline. Preserves
    // paragraph breaks without leaving giant gaps.
    .replace(/\n{3,}/g, "\n\n")
    // Trim trailing whitespace on every line.
    .replace(/[ \t]+\n/g, "\n")
    .trim();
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
