import { getAuthUserId } from "@convex-dev/auth/server";
import { mutation } from "./_generated/server";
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
    if (userId === null) throw new Error("Not authenticated");
    await rateLimiter.limit(ctx, "fileUpload", { key: userId, throws: true });
    return await ctx.storage.generateUploadUrl();
  },
});
