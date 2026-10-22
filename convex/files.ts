import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  mutation,
  query,
  internalMutation,
  internalQuery,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server";
import { requireFileStorageQuota } from "./billing/resourceQuota";
import { rateLimiter } from "./rateLimiter";
import { deleteSourceWithEvidence } from "./researchSources";
import {
  requireWorkspaceRole,
  resolveEffectiveWorkspaceRole,
} from "./workspaces";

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
 *   - the storageId isn't already referenced by another row
 *   - contentType in ALLOWED_TYPES
 *   - size <= MAX_FILE_SIZE_BYTES (read from `_storage`, not args)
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

/**
 * True if any app row (files, editorImages) points at this blob.
 * Upload-registration paths use it so a caller can't adopt — or get
 * us to delete — a blob that already belongs to someone else.
 */
export async function isStorageReferenced(
  ctx: QueryCtx | MutationCtx,
  storageId: Id<"_storage">,
): Promise<boolean> {
  const file = await ctx.db
    .query("files")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  if (file !== null) return true;
  const image = await ctx.db
    .query("editorImages")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  return image !== null;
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
    await requireWorkspaceRole(ctx, workspaceId, "editor");
    return await ctx.storage.generateUploadUrl();
  },
});

// ─── Register the uploaded file + schedule extraction ───────────────

export const saveUpload = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    storageId: v.id("_storage"),
    name: v.string(),
    // Client-declared; `contentType` is only a fallback when the upload
    // carried no Content-Type, `size` is ignored (`_storage.size` wins).
    contentType: v.string(),
    size: v.number(),
  },
  returns: v.id("files"),
  handler: async (ctx, args) => {
    const { userId } = await requireWorkspaceRole(
      ctx,
      args.workspaceId,
      "editor",
    );
    // Per-user upload rate limit — token bucket sized so a normal
    // dropzone-of-5 works but a runaway loop can't burn Node action
    // budget with 200 concurrent extractions.
    await rateLimiter.limit(ctx, "fileUpload", { key: userId, throws: true });
    const meta = await ctx.db.system.get(args.storageId);
    if (meta === null) throw new ConvexError("Uploaded file is missing.");
    // A blob another row already owns can't be adopted — and must never
    // reach the delete-on-reject paths below.
    if (await isStorageReferenced(ctx, args.storageId)) {
      throw new ConvexError("This upload is already registered.");
    }
    // Storage-recorded type wins; the extractor's magic-byte sniff is
    // the final gate either way.
    const contentType = meta.contentType ?? args.contentType;
    const size = meta.size;
    if (!ALLOWED_TYPES.has(contentType)) {
      // Best-effort: reclaim the (unreferenced) blob so a bad upload
      // doesn't leak a byte we'll never reference.
      await ctx.storage.delete(args.storageId).catch(() => {
        /* best effort */
      });
      throw new ConvexError(
        `Unsupported file type: ${contentType}. Only PDF and DOCX are allowed.`,
      );
    }
    if (size > MAX_FILE_SIZE_BYTES) {
      await ctx.storage.delete(args.storageId).catch(() => {});
      throw new ConvexError(
        `File too large: ${size} bytes (limit: ${MAX_FILE_SIZE_BYTES} bytes).`,
      );
    }
    // Plan-scoped storage cap (sum of file sizes vs plan.maxFileStorageMb).
    try {
      await requireFileStorageQuota(ctx, userId, size);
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
      contentType,
      size,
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
    await requireWorkspaceRole(ctx, workspaceId, "viewer");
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
  const effective = await resolveEffectiveWorkspaceRole(
    ctx,
    file.workspaceId,
    userId,
  );
  if (effective === null) return null;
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
    if (file === null) throw new ConvexError("File not found");
    await requireWorkspaceRole(ctx, file.workspaceId, "editor");
    if (file.processingStatus === "processing") {
      throw new ConvexError(
        "Already processing. Wait for the current run to finish before retrying.",
      );
    }
    await ctx.db.patch(file._id, {
      processingStatus: "pending",
      errorMessage: undefined,
      extractedChars: undefined,
      sourceCount: undefined,
      updatedAt: Date.now(),
    });
    // Clean up anything the previous attempt left behind; extraction
    // is scheduled only once that cleanup has fully finished.
    await cleanupThen(ctx, file._id, true);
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
    if (file === null) throw new ConvexError("File not found");
    await requireWorkspaceRole(ctx, file.workspaceId, "editor");
    await ctx.db.delete(file._id);
    // Derived rows (chunks, sources + their claimEvidence): one bounded
    // batch inline, the rest via a scheduled continuation.
    await cleanupThen(ctx, file._id, false);
    // Only delete the blob this row owned, and only if no other row
    // still points at it (legacy rows could share a storageId).
    if (!(await isStorageReferenced(ctx, file.storageId))) {
      await ctx.storage.delete(file.storageId).catch(() => {
        /* best-effort; blob may already be gone */
      });
    }
    return null;
  },
});

const CASCADE_BATCH = 500;

/** Delete one bounded batch of a file's derived rows; true once none remain. */
async function deleteDerivedRows(
  ctx: MutationCtx,
  fileId: Id<"files">,
): Promise<boolean> {
  const chunks = await ctx.db
    .query("fileChunks")
    .withIndex("by_file_and_chunk", (q) => q.eq("fileId", fileId))
    .take(CASCADE_BATCH);
  for (const c of chunks) await ctx.db.delete(c._id);
  if (chunks.length === CASCADE_BATCH) return false;
  const sources = await ctx.db
    .query("researchSources")
    .withIndex("by_file", (q) => q.eq("fileId", fileId))
    .take(10);
  for (const s of sources) {
    if (!(await deleteSourceWithEvidence(ctx, s._id))) return false;
  }
  return sources.length < 10;
}

/** Run a cleanup batch; reschedule until done, then optionally reprocess. */
async function cleanupThen(
  ctx: MutationCtx,
  fileId: Id<"files">,
  reprocess: boolean,
): Promise<void> {
  if (!(await deleteDerivedRows(ctx, fileId))) {
    await ctx.scheduler.runAfter(0, internal.files.cleanupDerivedRows, {
      fileId,
      reprocess,
    });
    return;
  }
  if (reprocess) {
    await ctx.scheduler.runAfter(
      0,
      internal.ai.fileProcess.processFileById,
      { fileId },
    );
  }
}

export const cleanupDerivedRows = internalMutation({
  args: { fileId: v.id("files"), reprocess: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { fileId, reprocess }) => {
    await cleanupThen(ctx, fileId, reprocess);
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
  returns: v.boolean(),
  handler: async (ctx, { fileId }) => {
    const file = await ctx.db.get(fileId);
    if (file === null || file.processingStatus !== "pending") return false;
    await ctx.db.patch(fileId, {
      processingStatus: "processing",
      updatedAt: Date.now(),
    });
    return true;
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
    if ((await ctx.db.get(fileId)) === null) return null;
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
    if ((await ctx.db.get(fileId)) === null) return null;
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
export const getFileForProcessing = internalQuery({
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
    // Deletion may have finished while the action was extracting text.
    const file = await ctx.db.get(args.fileId);
    if (file === null || file.processingStatus !== "processing") return 0;
    const now = Date.now();
    // Metadata row: title = filename, content = first-chunk preview
    // so the source list shows a snippet without loading the whole
    // extraction into the workspace list.
    const preview = args.chunks[0]?.slice(0, 500) ?? "";
    const sourceId = await ctx.db.insert("researchSources", {
      identityVersion: 1,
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
