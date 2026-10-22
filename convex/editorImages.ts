import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, mutation } from "./_generated/server";
import { loadDocumentWithRole } from "./documents";
import { isStorageReferenced } from "./files";
import { rateLimiter } from "./rateLimiter";

/**
 * Inline images embedded directly into a document body. Separate from
 * the `files` table on purpose — files trigger a text-extraction
 * pipeline and count against research storage; images are content,
 * not source material.
 *
 * Flow (client → server):
 *   1. `generateUploadUrl({ documentId })` — mutation. Rejects if the
 *      caller isn't an editor on the document's workspace, so the
 *      signed URL is bound to a doc-editor identity.
 *   2. Client POSTs bytes to that URL.
 *   3. `saveEditorImage({ documentId, storageId, contentType, size })`
 *      — action. Reads the first few bytes back out of storage,
 *      matches them against the declared contentType (magic-byte
 *      sniff), inserts an `editorImages` row for GC accounting, and
 *      returns a URL the editor can drop into the `Image` node's src.
 *
 * A malicious signed-in user therefore cannot: use us as a public
 * CDN for arbitrary bytes (contentType mismatch is rejected),
 * exhaust storage without an audit trail (every image has a row),
 * or attach an image to a document they can't edit.
 */

const ALLOWED_IMAGE_TYPES = new Set<string>([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export const generateUploadUrl = mutation({
  args: { documentId: v.id("documents") },
  returns: v.string(),
  handler: async (ctx, { documentId }) => {
    // Editor role required — the URL is signed for the caller's
    // session, so anyone who can't edit the doc shouldn't be able to
    // spend storage against it.
    const doc = await loadDocumentWithRole(ctx, documentId, "editor");
    await rateLimiter.limit(ctx, "fileUpload", { key: doc._id, throws: true });
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Peek at the first ~12 bytes of a Blob and decide whether they
 * match a claimed image content type. We only need a handful of
 * signatures; the client-declared `contentType` is untrusted, so we
 * refuse anything whose magic bytes don't match.
 */
function sniffImageBytes(
  bytes: Uint8Array,
  claimed: string,
): boolean {
  if (bytes.length < 4) return false;
  const b = bytes;
  switch (claimed) {
    case "image/png":
      // 89 50 4E 47 0D 0A 1A 0A
      return (
        b[0] === 0x89 &&
        b[1] === 0x50 &&
        b[2] === 0x4e &&
        b[3] === 0x47 &&
        b[4] === 0x0d &&
        b[5] === 0x0a &&
        b[6] === 0x1a &&
        b[7] === 0x0a
      );
    case "image/jpeg":
      // FF D8 FF
      return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/gif":
      // "GIF87a" or "GIF89a"
      return (
        b[0] === 0x47 &&
        b[1] === 0x49 &&
        b[2] === 0x46 &&
        b[3] === 0x38 &&
        (b[4] === 0x37 || b[4] === 0x39) &&
        b[5] === 0x61
      );
    case "image/webp":
      // "RIFF" ???? "WEBP"
      if (bytes.length < 12) return false;
      return (
        b[0] === 0x52 &&
        b[1] === 0x49 &&
        b[2] === 0x46 &&
        b[3] === 0x46 &&
        b[8] === 0x57 &&
        b[9] === 0x45 &&
        b[10] === 0x42 &&
        b[11] === 0x50
      );
    case "image/svg+xml": {
      // Not a magic-byte format; require the payload to start (after
      // optional BOM / whitespace) with `<` and contain `svg`. This is
      // deliberately loose — the real defense against script-in-SVG
      // XSS is to serve SVGs from a distinct origin, which Convex
      // storage does not do today. Follow-up: block SVG entirely if
      // Content-Security-Policy can't isolate them.
      const head = new TextDecoder().decode(bytes.slice(0, Math.min(bytes.length, 256)));
      return /^\s*(<\?xml[^>]*\?>\s*)?<svg\b/i.test(head);
    }
    default:
      return false;
  }
}

export const saveEditorImage = action({
  args: {
    documentId: v.id("documents"),
    storageId: v.id("_storage"),
    contentType: v.string(),
    size: v.number(),
  },
  returns: v.object({ url: v.string() }),
  handler: async (ctx, { documentId, storageId, contentType }) => {
    // Auth + doc-editor + blob-ownership gate BEFORE any of the
    // delete-on-reject paths below, so a caller can't delete someone
    // else's blob by passing its storageId.
    const size: number = await ctx.runMutation(internal.editorImages.assertCanAttachUpload, {
      documentId,
      storageId,
    });
    if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
      await ctx.storage.delete(storageId).catch((err) => {
        console.error("editorImages: cleanup after bad content type failed", err);
      });
      throw new ConvexError(`Unsupported image type: ${contentType}`);
    }
    if (size > MAX_IMAGE_BYTES) {
      await ctx.storage.delete(storageId).catch((err) => {
        console.error("editorImages: cleanup after oversize upload failed", err);
      });
      throw new ConvexError(
        `Image too large: ${size} bytes (limit ${MAX_IMAGE_BYTES}).`,
      );
    }

    // Magic-byte sniff — the client-declared contentType is
    // untrusted. Read only what we need for the signature; even for
    // WebP that's 12 bytes.
    const blob = await ctx.storage.get(storageId);
    if (blob === null) {
      throw new ConvexError("Uploaded image is missing from storage.");
    }
    const head = new Uint8Array(
      await blob.slice(0, Math.min(blob.size, 256)).arrayBuffer(),
    );
    if (!sniffImageBytes(head, contentType)) {
      await ctx.storage.delete(storageId).catch((err) => {
        console.error("editorImages: cleanup after failed sniff failed", err);
      });
      throw new ConvexError(
        `Uploaded bytes don't match declared type "${contentType}".`,
      );
    }

    const url = await ctx.storage.getUrl(storageId);
    if (url === null) {
      throw new ConvexError("Image storage entry is missing.");
    }

    // Record the image row so a future sweeper can find orphans when
    // its document is deleted or the image is removed from the doc
    // body.
    await ctx.runMutation(internal.editorImages.recordUploadedImage, {
      documentId,
      storageId,
      contentType,
      size,
    });

    return { url };
  },
});

export const assertCanAttachUpload = internalMutation({
  args: { documentId: v.id("documents"), storageId: v.id("_storage") },
  returns: v.number(),
  handler: async (ctx, { documentId, storageId }) => {
    await loadDocumentWithRole(ctx, documentId, "editor");
    if (await isStorageReferenced(ctx, storageId)) {
      throw new ConvexError("This upload is already registered.");
    }
    const meta = await ctx.db.system.get(storageId);
    if (meta === null) throw new ConvexError("Uploaded image is missing from storage.");
    return meta.size;
  },
});

/**
 * Internal-only sibling that writes the audit row. The action can't
 * hit the database directly — Convex actions have to funnel through
 * a mutation for writes.
 */
export const recordUploadedImage = internalMutation({
  args: {
    documentId: v.id("documents"),
    storageId: v.id("_storage"),
    contentType: v.string(),
    size: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    // Re-check edit access from inside the mutation. Actions run
    // outside the transactional guard, so anyone with a valid signed
    // upload URL could otherwise write a row for a doc they don't own
    // if we skipped this.
    const doc = await loadDocumentWithRole(ctx, args.documentId, "editor");
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const meta = await ctx.db.system.get(args.storageId);
    if (meta === null) throw new ConvexError("Image storage entry is missing.");
    await ctx.db.insert("editorImages", {
      documentId: args.documentId,
      workspaceId: doc.workspaceId,
      userId,
      storageId: args.storageId,
      contentType: args.contentType,
      size: meta.size,
    });
    return null;
  },
});
