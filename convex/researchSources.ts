import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { requireWorkspaceRole, requireWorkspaceRoleFor } from "./workspaces";

/**
 * Research sources attached to a workspace or a specific document.
 * Populated by Phase 5's file-ingestion + web-import pipelines; this
 * module is the schema + CRUD stub so Phase 4 context-aware prompt
 * injection can already read from the table.
 *
 * Reads are workspace-viewer-gated, writes are workspace-editor-gated.
 * A source can be workspace-wide (documentId=undefined) or scoped to
 * a specific document; the context builder filters by whichever level
 * the caller is currently editing.
 */

const CONTENT_MAX_CHARS = 8000;

const sourceShape = v.object({
  _id: v.id("researchSources"),
  _creationTime: v.number(),
  workspaceId: v.id("workspaces"),
  documentId: v.optional(v.id("documents")),
  title: v.string(),
  url: v.optional(v.string()),
  content: v.string(),
  authors: v.optional(v.array(v.string())),
  year: v.optional(v.number()),
  doi: v.optional(v.string()),
  journal: v.optional(v.string()),
  origin: v.optional(
    v.union(
      v.literal("upload"),
      v.literal("crossref"),
      v.literal("openalex"),
      v.literal("arxiv"),
      v.literal("semantic-scholar"),
      v.literal("manual"),
    ),
  ),
  fileId: v.optional(v.id("files")),
  updatedAt: v.number(),
});

const toSource = (r: Doc<"researchSources">) => ({
  _id: r._id,
  _creationTime: r._creationTime,
  workspaceId: r.workspaceId,
  documentId: r.documentId,
  title: r.title,
  url: r.url,
  content: r.content,
  authors: r.authors,
  year: r.year,
  doi: r.doi,
  journal: r.journal,
  origin: r.origin,
  fileId: r.fileId,
  updatedAt: r.updatedAt,
});

const EVIDENCE_DELETE_BATCH = 500;

/**
 * Delete a source plus everything pointing at it (claimEvidence,
 * fileChunks) in one bounded batch. Returns false if rows remain —
 * the caller must schedule a continuation; the source row itself is
 * only deleted once nothing references it.
 */
export async function deleteSourceWithEvidence(
  ctx: MutationCtx,
  sourceId: Id<"researchSources">,
): Promise<boolean> {
  const evidence = await ctx.db
    .query("claimEvidence")
    .withIndex("by_source", (q) => q.eq("sourceId", sourceId))
    .take(EVIDENCE_DELETE_BATCH);
  for (const e of evidence) await ctx.db.delete(e._id);
  if (evidence.length === EVIDENCE_DELETE_BATCH) return false;
  const chunks = await ctx.db
    .query("fileChunks")
    .withIndex("by_source", (q) => q.eq("sourceId", sourceId))
    .take(EVIDENCE_DELETE_BATCH);
  for (const c of chunks) await ctx.db.delete(c._id);
  if (chunks.length === EVIDENCE_DELETE_BATCH) return false;
  if ((await ctx.db.get(sourceId)) !== null) await ctx.db.delete(sourceId);
  return true;
}

export const removeCascade = internalMutation({
  args: { sourceId: v.id("researchSources") },
  returns: v.null(),
  handler: async (ctx, { sourceId }) => {
    if (!(await deleteSourceWithEvidence(ctx, sourceId))) {
      await ctx.scheduler.runAfter(0, internal.researchSources.removeCascade, {
        sourceId,
      });
    }
    return null;
  },
});

export const listForWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(sourceShape),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "viewer");
    // Cap at 200 so a very research-heavy workspace can't blow up
    // the prompt-injection helper that consumes this list.
    const rows = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(200);
    return rows.map(toSource);
  },
});

/**
 * The research page's "Saved sources" list: newest first, a page at a
 * time, so nothing past `listForWorkspace`'s 200-row cap goes missing.
 */
export const listPageForWorkspace = query({
  args: {
    workspaceId: v.id("workspaces"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(sourceShape),
  handler: async (ctx, { workspaceId, paginationOpts }) => {
    await requireWorkspaceRole(ctx, workspaceId, "viewer");
    const result = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .order("desc")
      .paginate(paginationOpts);
    return { ...result, page: result.page.map(toSource) };
  },
});

export const listForDocument = query({
  args: { documentId: v.id("documents") },
  returns: v.array(sourceShape),
  handler: async (ctx, { documentId }) => {
    const doc = await ctx.db.get(documentId);
    if (doc === null) throw new ConvexError("Document not found");
    if (doc.workspaceId === undefined) {
      const userId = await getAuthUserId(ctx);
      if (userId === null || userId !== doc.userId) {
        throw new ConvexError("Not authorized");
      }
    } else {
      await requireWorkspaceRole(ctx, doc.workspaceId, "viewer");
    }
    const rows = await ctx.db
      .query("researchSources")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .take(100);
    return rows.map(toSource);
  },
});

/**
 * Manually create a source. Phase 5 will add file-ingestion and
 * URL-import flows that call this same mutation. Kept generic so
 * the mutation surface is stable regardless of how content lands.
 */
export const create = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    documentId: v.optional(v.id("documents")),
    title: v.string(),
    url: v.optional(v.string()),
    content: v.string(),
  },
  returns: v.id("researchSources"),
  handler: async (ctx, args) => {
    const { userId } = await requireWorkspaceRole(
      ctx,
      args.workspaceId,
      "editor",
    );
    if (args.title.trim().length === 0) throw new ConvexError("Title required");
    if (args.content.length > CONTENT_MAX_CHARS) {
      throw new ConvexError(
        `Content too long (${CONTENT_MAX_CHARS} chars max — truncate before saving)`,
      );
    }
    // If a documentId is passed it must belong to the same workspace.
    if (args.documentId !== undefined) {
      const doc = await ctx.db.get(args.documentId);
      if (doc === null || doc.workspaceId !== args.workspaceId) {
        throw new ConvexError("Document not in that workspace");
      }
    }
    return await ctx.db.insert("researchSources", {
      workspaceId: args.workspaceId,
      documentId: args.documentId,
      userId,
      title: args.title.trim(),
      url: args.url?.trim() || undefined,
      content: args.content,
      updatedAt: Date.now(),
    });
  },
});

export const remove = mutation({
  args: { id: v.id("researchSources") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (row === null) throw new ConvexError("Source not found");
    await requireWorkspaceRole(ctx, row.workspaceId, "editor");
    // Cascade claimEvidence + chunks so nothing dangles; oversized
    // cascades finish in a scheduled continuation.
    if (!(await deleteSourceWithEvidence(ctx, id))) {
      await ctx.scheduler.runAfter(0, internal.researchSources.removeCascade, {
        sourceId: id,
      });
    }
    return null;
  },
});

/**
 * Internal — called by the research-provider action after fetching a
 * normalized record. Dedupes on DOI (a paper saved twice from
 * different providers ends up as one row, keeping the first) and
 * gates on the caller's workspace membership even though the action
 * already checked auth — belt + suspenders against a future bug in
 * the action layer.
 */
/**
 * Public mutation for saving a search result from the client. Sits
 * on top of `saveNormalized` (which stays internal for the Node
 * action layer to call). Editor+ workspace role required — the
 * mutation authorizes via the caller's own auth context.
 */
export const saveSearchResult = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    documentId: v.optional(v.id("documents")),
    title: v.string(),
    url: v.optional(v.string()),
    content: v.string(),
    authors: v.optional(v.array(v.string())),
    year: v.optional(v.number()),
    doi: v.optional(v.string()),
    journal: v.optional(v.string()),
    origin: v.union(
      v.literal("crossref"),
      v.literal("openalex"),
      v.literal("arxiv"),
      v.literal("semantic-scholar"),
      v.literal("manual"),
    ),
  },
  returns: v.id("researchSources"),
  handler: async (ctx, args) => {
    const { userId } = await requireWorkspaceRole(
      ctx,
      args.workspaceId,
      "editor",
    );
    return await saveNormalizedImpl(ctx, { ...args, userId });
  },
});

/**
 * Internal wrapper around saveNormalizedImpl. Kept public via
 * `internal.researchSources.saveNormalized` so Node-runtime actions
 * (e.g. file extraction) can still call in from a runMutation.
 */
export const saveNormalized = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    documentId: v.optional(v.id("documents")),
    userId: v.id("users"),
    title: v.string(),
    url: v.optional(v.string()),
    content: v.string(),
    authors: v.optional(v.array(v.string())),
    year: v.optional(v.number()),
    doi: v.optional(v.string()),
    journal: v.optional(v.string()),
    origin: v.optional(
      v.union(
        v.literal("upload"),
        v.literal("crossref"),
        v.literal("openalex"),
        v.literal("arxiv"),
        v.literal("semantic-scholar"),
        v.literal("manual"),
      ),
    ),
  },
  returns: v.id("researchSources"),
  handler: async (ctx, args) => {
    // Internal caller has already vetted access, but re-check as a
    // belt-and-suspenders measure so a future bug in an action can't
    // bypass workspace ACL.
    await requireWorkspaceRoleFor(ctx, args.workspaceId, args.userId, "editor");
    return await saveNormalizedImpl(ctx, args);
  },
});

/**
 * Shared write path used by both saveSearchResult (public mutation
 * called from the client) and saveNormalized (internal, called from
 * Node actions). Handles DOI-dedup and content-refresh in one place.
 */
async function saveNormalizedImpl(
  ctx: MutationCtx,
  args: {
    workspaceId: Id<"workspaces">;
    documentId?: Id<"documents">;
    userId: Id<"users">;
    title: string;
    url?: string;
    content: string;
    authors?: string[];
    year?: number;
    doi?: string;
    journal?: string;
    origin?:
      | "upload"
      | "crossref"
      | "openalex"
      | "arxiv"
      | "semantic-scholar"
      | "manual";
  },
): Promise<Id<"researchSources">> {
  // A documentId must belong to the target workspace — otherwise a
  // caller could attach sources to (and surface them in) a document
  // in a workspace they can't access.
  if (args.documentId !== undefined) {
    const doc = await ctx.db.get(args.documentId);
    if (doc === null || doc.workspaceId !== args.workspaceId) {
      throw new ConvexError("Document not in that workspace");
    }
  }
  // Abstract-sized, never full text (see schema).
  const content = args.content.slice(0, CONTENT_MAX_CHARS);
  // Dedupe by DOI within the same workspace so re-saving the same
  // paper from a different provider is a no-op that returns the
  // existing row instead of creating a duplicate.
  if (args.doi) {
    const sameWorkspace = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace_and_doi", (q) =>
        q.eq("workspaceId", args.workspaceId).eq("doi", args.doi),
      )
      .first();
    if (sameWorkspace) {
      // Refresh the content in case the new provider has a better
      // abstract. Everything else stays put.
      if (content.length > sameWorkspace.content.length) {
        await ctx.db.patch(sameWorkspace._id, {
          content,
          updatedAt: Date.now(),
        });
      }
      return sameWorkspace._id;
    }
  }
  return await ctx.db.insert("researchSources", {
    workspaceId: args.workspaceId,
    documentId: args.documentId,
    userId: args.userId,
    title: args.title.trim() || "(untitled)",
    url: args.url,
    content,
    authors: args.authors,
    year: args.year,
    doi: args.doi,
    journal: args.journal,
    origin: args.origin ?? "manual",
    updatedAt: Date.now(),
  });
}
