import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { rateLimiter } from "./rateLimiter";

/**
 * Inline images embedded directly into a document body. Separate from
 * the `files` table on purpose — files trigger a text-extraction
 * pipeline and count against research storage; images are content, not
 * source material. Anyone signed in can generate an upload URL and
 * resolve the resulting storage id to a public URL for the editor's
 * <img src>.
 *
 * We do NOT persist a row per image here: the image's storage id is
 * embedded in the document JSON (as the resolved URL) and Convex GC
 * won't reap orphaned storage until a background job walks all
 * documents. That's an acceptable tradeoff for shipping; a sweeper can
 * come later if storage cost becomes a real problem.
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
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    await rateLimiter.limit(ctx, "fileUpload", { key: userId, throws: true });
    return await ctx.storage.generateUploadUrl();
  },
});

export const saveEditorImage = mutation({
  args: {
    storageId: v.id("_storage"),
    contentType: v.string(),
    size: v.number(),
  },
  returns: v.object({ url: v.string() }),
  handler: async (ctx, { storageId, contentType, size }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
      await ctx.storage.delete(storageId).catch(() => {});
      throw new Error(`Unsupported image type: ${contentType}`);
    }
    if (size > MAX_IMAGE_BYTES) {
      await ctx.storage.delete(storageId).catch(() => {});
      throw new Error(
        `Image too large: ${size} bytes (limit ${MAX_IMAGE_BYTES}).`,
      );
    }
    const url = await ctx.storage.getUrl(storageId);
    if (url === null) {
      throw new Error("Image storage entry is missing.");
    }
    return { url };
  },
});
