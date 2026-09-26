import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internalMutation, mutation } from "./_generated/server";
import { isStorageReferenced } from "./files";
import { rateLimiter } from "./rateLimiter";

/**
 * Sibling of `importDocx.run` — lives in a default-runtime file so it
 * can be a mutation. The DOCX import flow needs two hops:
 *   1. Client generates an upload URL (this mutation)
 *   2. Client POSTs the .docx bytes to that URL
 *   3. Client calls the `importDocx.run` action with the storageId
 *
 * We rate-limit against the caller so a runaway loop can't burn
 * storage. Auth-only gating (no doc scoping) is fine because the
 * uploaded blob only leaves storage as parsed HTML, not as a served
 * asset.
 */
export const generateImportUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    await rateLimiter.limit(ctx, "fileUpload", { key: userId, throws: true });
    return await ctx.storage.generateUploadUrl();
  },
});

/** Import uploads are consumed right after upload; older blobs aren't. */
const IMPORT_UPLOAD_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Gate for `importDocx.run`, which reads and then DELETES the blob.
 * Requires auth and only accepts a fresh blob that no app row
 * (files, editorImages) owns — so a caller can't read or destroy
 * someone else's stored file by passing its storageId.
 *
 * ponytail: stateless check — any signed-in user holding a fresh,
 * unregistered storageId passes. Storage ids are only returned to the
 * uploader, so that's the uploader in practice; a strict per-user
 * binding needs an `importUploads` table (userId, storageId).
 */
export const claimImportUpload = internalMutation({
  args: { storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, { storageId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const meta = await ctx.db.system.get(storageId);
    if (meta === null) throw new ConvexError("Uploaded file is missing.");
    if (
      Date.now() - meta._creationTime > IMPORT_UPLOAD_MAX_AGE_MS ||
      (await isStorageReferenced(ctx, storageId))
    ) {
      throw new ConvexError("Not an import upload.");
    }
    return null;
  },
});
