import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { loadDocumentWithRole } from "./documents";

/**
 * Claims marked in a document. The editor's `claim` mark carries the
 * claim's id; evidence links through claimEvidence.claimId. A claim
 * with no "supporting" evidence is unsupported.
 */

const MAX_CLAIM_CHARS = 1000;
const MAX_CLAIMS_PER_DOC = 200;

export const create = mutation({
  args: { documentId: v.id("documents"), text: v.string() },
  returns: v.id("claims"),
  handler: async (ctx, { documentId, text }) => {
    const doc = await loadDocumentWithRole(ctx, documentId, "editor");
    const userId = (await getAuthUserId(ctx))!; // checked by loadDocumentWithRole
    const trimmed = text.trim();
    if (trimmed.length === 0) throw new ConvexError("Select the claim text first.");
    if (trimmed.length > MAX_CLAIM_CHARS) {
      throw new ConvexError(`A claim is at most ${MAX_CLAIM_CHARS} characters.`);
    }
    if (doc.workspaceId === undefined) {
      throw new ConvexError("This document isn't in a workspace yet.");
    }
    return await ctx.db.insert("claims", {
      workspaceId: doc.workspaceId,
      documentId,
      userId,
      text: trimmed,
    });
  },
});

export const listForDocument = query({
  args: { documentId: v.id("documents") },
  returns: v.array(
    v.object({
      _id: v.id("claims"),
      text: v.string(),
      supporting: v.number(),
      conflicting: v.number(),
    }),
  ),
  handler: async (ctx, { documentId }) => {
    await loadDocumentWithRole(ctx, documentId, "viewer");
    const claims = await ctx.db
      .query("claims")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .take(MAX_CLAIMS_PER_DOC);
    return await Promise.all(
      claims.map(async (c) => {
        const evidence = await ctx.db
          .query("claimEvidence")
          .withIndex("by_claim", (q) => q.eq("claimId", c._id))
          .take(50);
        return {
          _id: c._id,
          text: c.text,
          supporting: evidence.filter((e) => e.role === "supporting").length,
          conflicting: evidence.filter((e) => e.role === "conflicting").length,
        };
      }),
    );
  },
});

export const remove = mutation({
  args: { claimId: v.id("claims") },
  returns: v.null(),
  handler: async (ctx, { claimId }) => {
    const claim = await ctx.db.get(claimId);
    if (claim === null) return null;
    await loadDocumentWithRole(ctx, claim.documentId, "editor");
    await deleteClaim(ctx, claimId);
    return null;
  },
});

async function deleteClaim(ctx: MutationCtx, claimId: Id<"claims">) {
  const evidence = await ctx.db
    .query("claimEvidence")
    .withIndex("by_claim", (q) => q.eq("claimId", claimId))
    .take(50);
  for (const e of evidence) await ctx.db.delete(e._id);
  await ctx.db.delete(claimId);
}

/** Cascade for document deletion. */
export async function deleteClaimsForDocument(
  ctx: MutationCtx,
  documentId: Id<"documents">,
) {
  const claims = await ctx.db
    .query("claims")
    .withIndex("by_document", (q) => q.eq("documentId", documentId))
    .take(MAX_CLAIMS_PER_DOC);
  for (const c of claims) await deleteClaim(ctx, c._id);
}
