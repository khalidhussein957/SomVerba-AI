import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  mutation,
  query,
  internalMutation,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server";
import { requireFileStorageQuota } from "./billing/resourceQuota";
import { rateLimiter } from "./rateLimiter";
import { getMembership, roleAtLeast } from "./workspaces";

/**
 * File uploads. Convex file storage holds the actual bytes; this
 * module records metadata + kicks off the extraction pipeline. Files
 * are workspace-scoped; access is gated by workspace membership.
 *
 * Client flow:
 *   1. Call `generateUploadUrl` — returns a signed one-time POST URL.
 *   2. Upload the file to that URL with `fetch` (Content-Type set).
 *   3. Call `saveUpload({ storageId, workspaceId, name, contentType,
 *      size })` to register the row + schedule extraction.
 *
 * Server-side we validate:
 *   - workspace editor+ (viewers can't upload)
 *   - contentType in ALLOWED_TYPES
 *   - size <= MAX_FILE_SIZE_BYTES
 */

// PDFs + DOCXs only for MVP. Add more types (Markdown, plain text,
// RTF) as the extractor gains support.
const ALLOWED_TYPES = new Set<string>([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const fileShape = v.object({
  _id: v.id("files"),
  _creationTime: v.number(),
  workspaceId: v.id("workspaces"),
  userId: v.id("users"),
  name: v.string(),
  contentType: v.string(),
  size: v.number(),
  processingStatus: v.union(
    v.literal("pending"),
    v.literal("processing"),
    v.literal("done"),
    v.literal("failed"),
  ),
  errorMessage: v.optional(v.string()),
  extractedChars: v.optional(v.number()),
  sourceCount: v.optional(v.number()),
  updatedAt: v.number(),
});

async function requireWorkspace(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
  minimum: "viewer" | "editor" | "admin",
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not authenticated");
  const membership = await getMembership(ctx, workspaceId, userId);
  if (membership === null) throw new Error("Not authorized");
  if (!roleAtLeast(membership.role, minimum)) {
    throw new Error(`Requires ${minimum} role`);
  }
  return userId;
}

// ─── Upload URL generation ──────────────────────────────────────────

/**
 * Returns a signed one-time upload URL. Client `POST`s the file body
 * to this URL (Content-Type header must match what we validate on
 * `saveUpload`). URL is scoped to the current auth session by Convex.
 */
export const generateUploadUrl = mutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.string(),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspace(ctx, workspaceId, "editor");
    return await ctx.storage.generateUploadUrl();
  },
});

// ─── Register the uploaded file + schedule extraction ───────────────

export const saveUpload = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    storageId: v.id("_storage"),
    name: v.string(),
    contentType: v.string(),
    size: v.number(),
  },
  returns: v.id("files"),
  handler: async (ctx, args) => {
    const userId = await requireWorkspace(ctx, args.workspaceId, "editor");
    // Per-user upload rate limit — token bucket sized so a normal
    // dropzone-of-5 works but a runaway loop can't burn Node action
    // budget with 200 concurrent extractions.
    await rateLimiter.limit(ctx, "fileUpload", { key: userId, throws: true });
    if (!ALLOWED_TYPES.has(args.contentType)) {
      // Best-effort: try to reclaim the storage blob so a bad upload
      // doesn't leak a byte we'll never reference.
      await ctx.storage.delete(args.storageId).catch(() => {
        /* best effort */
      });
      throw new Error(
        `Unsupported file type: ${args.contentType}. Only PDF and DOCX are allowed.`,
      );
    }
    if (args.size > MAX_FILE_SIZE_BYTES) {
      await ctx.storage.delete(args.storageId).catch(() => {});
      throw new Error(
        `File too large: ${args.size} bytes (limit: ${MAX_FILE_SIZE_BYTES} bytes).`,
      );
    }
    // Plan-scoped storage cap (sum of file sizes vs plan.maxFileStorageMb).
    try {
      await requireFileStorageQuota(ctx, userId, args.size);
    } catch (err) {
      await ctx.storage.delete(args.storageId).catch(() => {});
      throw err;
    }
    const name = args.name.trim() || "Untitled";
    const fileId = await ctx.db.insert("files", {
      workspaceId: args.workspaceId,
      userId,
      storageId: args.storageId,
      name,
      contentType: args.contentType,
      size: args.size,
      processingStatus: "pending",
      updatedAt: Date.now(),
    });
    // Kick off extraction. Runs in a Node action (needs pdf-parse +
    // mammoth) so we schedule rather than call directly from this
    // default-runtime mutation. Delayed 0ms so it runs immediately.
    await ctx.scheduler.runAfter(
      0,
      internal.ai.fileProcess.processFileById,
      { fileId },
    );
    return fileId;
  },
});

// ─── Queries ────────────────────────────────────────────────────────

export const listForWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(fileShape),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspace(ctx, workspaceId, "viewer");
    const rows = await ctx.db
      .query("files")
      .withIndex("by_workspace_and_updated", (q) =>
        q.eq("workspaceId", workspaceId),
      )
      .order("desc")
      .take(200);
    return rows.map((f) => ({
      _id: f._id,
      _creationTime: f._creationTime,
      workspaceId: f.workspaceId,
      userId: f.userId,
      name: f.name,
      contentType: f.contentType,
      size: f.size,
      processingStatus: f.processingStatus,
      errorMessage: f.errorMessage,
      extractedChars: f.extractedChars,
      sourceCount: f.sourceCount,
      updatedAt: f.updatedAt,
    }));
  },
});

export const getDownloadUrl = query({
  args: { fileId: v.id("files") },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { fileId }) => {
    const file = await loadOwnedForRead(ctx, fileId);
    if (file === null) return null;
    return await ctx.storage.getUrl(file.storageId);
  },
});

async function loadOwnedForRead(
  ctx: QueryCtx,
  fileId: Id<"files">,
): Promise<Doc<"files"> | null> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) return null;
  const file = await ctx.db.get(fileId);
  if (file === null) return null;
  const membership = await getMembership(ctx, file.workspaceId, userId);
  if (membership === null) return null;
  return file;
}

/**
 * Manually re-run extraction on a file that failed (or is stuck in
 * `pending` because the initial scheduler write dropped). Wipes any
 * partial derived rows from the previous attempt so the extractor
 * starts clean, then reschedules the action.
 */
export const retryProcessing = mutation({
  args: { fileId: v.id("files") },
  returns: v.null(),
  handler: async (ctx, { fileId }) => {
    const file = await ctx.db.get(fileId);
    if (file === null) throw new Error("File not found");
    await requireWorkspace(ctx, file.workspaceId, "editor");
    if (file.processingStatus === "processing") {
      throw new Error(
        "Already processing. Wait for the current run to finish before retrying.",
      );
    }
    // Clean up anything the previous attempt might have left behind.
    const chunks = await ctx.db
      .query("fileChunks")
      .withIndex("by_file_and_chunk", (q) => q.eq("fileId", file._id))
      .collect();
    for (const c of chunks) await ctx.db.delete(c._id);
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_file", (q) => q.eq("fileId", file._id))
      .collect();
    for (const s of sources) await ctx.db.delete(s._id);
    await ctx.db.patch(file._id, {
      processingStatus: "pending",
      errorMessage: undefined,
      extractedChars: undefined,
      sourceCount: undefined,
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(
      0,
      internal.ai.fileProcess.processFileById,
      { fileId },
    );
    return null;
  },
});

// ─── Delete ─────────────────────────────────────────────────────────

/**
 * Delete the file + its storage blob + every derived row. All DB
 * deletes happen inside the same mutation so partial-failure states
 * are impossible — either the whole cascade lands or none of it
 * does. Storage-blob deletion is best-effort at the end (the row
 * is authoritative; a leaked blob is a small cleanup, a stuck row
 * is a real bug).
 */
export const remove = mutation({
  args: { fileId: v.id("files") },
  returns: v.null(),
  handler: async (ctx, { fileId }) => {
    const file = await ctx.db.get(fileId);
    if (file === null) throw new Error("File not found");
    await requireWorkspace(ctx, file.workspaceId, "editor");
    // Chunks first (the biggest table), then metadata rows, then the
    // file row itself. All deletes go through the same mutation so
    // they commit atomically.
    const chunks = await ctx.db
      .query("fileChunks")
      .withIndex("by_file_and_chunk", (q) => q.eq("fileId", file._id))
      .collect();
    for (const c of chunks) await ctx.db.delete(c._id);
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_file", (q) => q.eq("fileId", file._id))
      .collect();
    for (const s of sources) await ctx.db.delete(s._id);
    await ctx.db.delete(file._id);
    // Storage blob comes last — the DB rows are the source of truth,
    // and a lingering blob will be swept by a future cleanup pass.
    await ctx.storage.delete(file.storageId).catch(() => {
      /* best-effort; blob may already be gone */
    });
    return null;
  },
});

// ─── Internal helpers used by the extraction pipeline ───────────────

/**
 * Called from the Node-runtime file processor to mark a file as
 * "processing" before it starts extraction — surfaces UI progress
 * without blocking the extraction round-trip.
 */
export const markProcessing = internalMutation({
  args: { fileId: v.id("files") },
  returns: v.null(),
  handler: async (ctx, { fileId }) => {
    await ctx.db.patch(fileId, {
      processingStatus: "processing",
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const markProcessed = internalMutation({
  args: {
    fileId: v.id("files"),
    extractedChars: v.number(),
    sourceCount: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { fileId, extractedChars, sourceCount }) => {
    await ctx.db.patch(fileId, {
      processingStatus: "done",
      extractedChars,
      sourceCount,
      errorMessage: undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const markFailed = internalMutation({
  args: { fileId: v.id("files"), errorMessage: v.string() },
  returns: v.null(),
  handler: async (ctx, { fileId, errorMessage }) => {
    await ctx.db.patch(fileId, {
      processingStatus: "failed",
      errorMessage: errorMessage.slice(0, 500),
      updatedAt: Date.now(),
    });
    return null;
  },
});

/**
 * Internal — read the raw file bytes for processing. Returns null
 * (not throws) so the extraction action can fail cleanly if the
 * blob disappeared mid-pipeline.
 */
export const getFileForProcessing = internalMutation({
  args: { fileId: v.id("files") },
  returns: v.union(
    v.null(),
    v.object({
      storageId: v.id("_storage"),
      contentType: v.string(),
      workspaceId: v.id("workspaces"),
      userId: v.id("users"),
      name: v.string(),
    }),
  ),
  handler: async (ctx, { fileId }) => {
    const file = await ctx.db.get(fileId);
    if (file === null) return null;
    return {
      storageId: file.storageId,
      contentType: file.contentType,
      workspaceId: file.workspaceId,
      userId: file.userId,
      name: file.name,
    };
  },
});

/**
 * Internal — after extraction, create ONE researchSources metadata
 * row (the citable source) plus N fileChunks rows (the bulk text).
 * Runs in a single mutation so the two writes are transactional —
 * we never end up with dangling chunks that don't point at a source.
 */
export const insertExtractedSources = internalMutation({
  args: {
    fileId: v.id("files"),
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    title: v.string(),
    chunks: v.array(v.string()),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const now = Date.now();
    // Metadata row: title = filename, content = first-chunk preview
    // so the source list shows a snippet without loading the whole
    // extraction into the workspace list.
    const preview = args.chunks[0]?.slice(0, 500) ?? "";
    const sourceId = await ctx.db.insert("researchSources", {
      workspaceId: args.workspaceId,
      userId: args.userId,
      title: args.title,
      content: preview,
      fileId: args.fileId,
      origin: "upload",
      updatedAt: now,
    });
    // Chunk rows: bulk extracted text used by the AI context builder.
    for (let i = 0; i < args.chunks.length; i++) {
      await ctx.db.insert("fileChunks", {
        fileId: args.fileId,
        workspaceId: args.workspaceId,
        sourceId,
        chunkIndex: i,
        content: args.chunks[i],
      });
    }
    return args.chunks.length;
  },
});
