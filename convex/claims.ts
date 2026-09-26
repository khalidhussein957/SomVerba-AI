import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { loadDocumentWithRole } from "./documents";
import schema from "./schema";

/**
 * Claims marked in a document. The editor's `claim` mark carries the
 * claim's id; evidence links through claimEvidence.claimId. A claim
 * with no "supporting" evidence is unsupported.
 */

const MAX_CLAIM_CHARS = 1000;
const MAX_CLAIMS_PER_DOC = 200;
// Sources judged per "Find evidence" run, and excerpt length each: one
// AI request covers them all.
const EVIDENCE_SOURCES = 8;
const EVIDENCE_EXCERPT_CHARS = 1500;

const evidenceRole = schema.tables.claimEvidence.validator.fields.role;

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
      evidence: v.array(
        v.object({ sourceTitle: v.string(), role: evidenceRole, quote: v.string() }),
      ),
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
        const shown = evidence.filter(
          (e) => e.role === "supporting" || e.role === "conflicting",
        );
        return {
          _id: c._id,
          text: c.text,
          evidence: await Promise.all(
            shown.map(async (e) => ({
              sourceTitle: (await ctx.db.get(e.sourceId))?.title ?? "Deleted source",
              role: e.role,
              quote: e.quote ?? "",
            })),
          ),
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

/** Claim + its workspace's newest sources, for ai/claimActions. */
export const getForEvidence = internalQuery({
  args: { claimId: v.id("claims") },
  returns: v.object({
    text: v.string(),
    workspaceId: v.id("workspaces"),
    sources: v.array(v.object({ _id: v.id("researchSources"), label: v.string() })),
  }),
  handler: async (ctx, { claimId }) => {
    const claim = await ctx.db.get(claimId);
    if (claim === null) throw new ConvexError("Claim not found");
    // Runs under the calling action's auth.
    await loadDocumentWithRole(ctx, claim.documentId, "editor");
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", claim.workspaceId))
      .order("desc")
      .take(EVIDENCE_SOURCES);
    return {
      text: claim.text,
      workspaceId: claim.workspaceId,
      sources: sources.map((s) => ({
        _id: s._id,
        label: [
          s.title,
          [s.authors?.slice(0, 3).join(", "), s.year].filter(Boolean).join(", "),
          s.content.slice(0, EVIDENCE_EXCERPT_CHARS),
        ]
          .filter(Boolean)
          .join("\n"),
      })),
    };
  },
});

/** Replace a claim's evidence with a fresh AI run's verdicts. */
export const saveEvidence = internalMutation({
  args: {
    claimId: v.id("claims"),
    rows: v.array(
      v.object({
        sourceId: v.id("researchSources"),
        role: evidenceRole,
        quote: v.string(),
        notes: v.string(),
        aiConfidence: v.number(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { claimId, rows }) => {
    const claim = await ctx.db.get(claimId);
    if (claim === null) return null;
    const old = await ctx.db
      .query("claimEvidence")
      .withIndex("by_claim", (q) => q.eq("claimId", claimId))
      .take(50);
    for (const e of old) await ctx.db.delete(e._id);
    for (const r of rows) {
      await ctx.db.insert("claimEvidence", {
        ...r,
        claimId,
        workspaceId: claim.workspaceId,
        claim: claim.text,
      });
    }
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

const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Daily: delete claims whose mark is gone from their saved document
 * (text deleted, or the mark was never saved). Only claims older than
 * a day, so deleting a sentence and pressing undo can't lose a claim
 * and its evidence. Pages through all claims, rescheduling itself.
 */
export const sweepOrphans = internalMutation({
  args: { cursor: v.optional(v.string()), before: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { cursor, before }) => {
    const cutoff = before ?? Date.now() - ORPHAN_AGE_MS;
    // ponytail: scans every claim daily; add a by-document sweep on
    // save if the table grows large.
    const page = await ctx.db
      .query("claims")
      .paginate({ numItems: 100, cursor: cursor ?? null });
    for (const c of page.page) {
      if (c._creationTime >= cutoff) continue;
      const doc = await ctx.db.get(c.documentId);
      if (!doc?.contentJson.includes(c._id)) await deleteClaim(ctx, c._id);
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.claims.sweepOrphans, {
        cursor: page.continueCursor,
        before: cutoff,
      });
    }
    return null;
  },
});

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
