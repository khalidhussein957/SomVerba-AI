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

import { researchMetadataFields, mergeProvenance, safeWebUrl, sourceKey, validDoi,
  type Provenance, type OpenAccess } from "./researchMetadata";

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

import { findSource, identityPatch, prepareSourceScope } from "./sourceIdentity";

const CONTENT_MAX_CHARS = 8000;

const sourceShape = v.object({
  ...researchMetadataFields,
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
  externalId: r.externalId,
  provenance: r.provenance,
  openAccess: r.openAccess,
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
      identityVersion: 1,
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
 * Public mutation for saving a search result from the client. Sits
 * on top of `saveNormalized` (which stays internal for the Node
 * action layer to call). Editor+ workspace role required — the
 * mutation authorizes via the caller's own auth context.
 */
export const saveSearchResult = mutation({
  args: {
    ...researchMetadataFields,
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
    ...researchMetadataFields,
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
 * Node actions). Handles stable-identifier deduplication and provider observations.
 */
async function saveNormalizedImpl(
  ctx: MutationCtx,
  args: {
    workspaceId: Id<"workspaces">;
    documentId?: Id<"documents">;
    userId: Id<"users">;
    externalId?: string;
    provenance?: Provenance[];
    openAccess?: OpenAccess;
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
  if ((args.externalId?.length ?? 0) > 2048 || (args.doi?.length ?? 0) > 2048) {
    throw new ConvexError("Identifier too long");
  }
  // These observations are client-supplied, not verified provider assertions.
  if ((args.provenance?.length ?? 0) > 4) throw new ConvexError("Too many provider observations");
  for (const p of args.provenance ?? []) {
    if (!Number.isFinite(p.retrievedAt) || p.retrievedAt < 0 || p.retrievedAt > Date.now() + 60_000 ||
        p.externalId.length > 2048 || p.title.length > 2000 ||
        p.authors.length > 100 || p.authors.some(a => a.length > 300) ||
        (p.abstract?.length ?? 0) > 8000 || (p.journal?.length ?? 0) > 2000 ||
        (p.doi?.length ?? 0) > 2048) throw new ConvexError("Invalid provider observation");
  }
  const oaUrl = safeWebUrl(args.openAccess?.url);
  if (args.openAccess && (!oaUrl || (args.openAccess.license?.length ?? 0) > 200 ||
      (args.openAccess.version?.length ?? 0) > 200)) throw new ConvexError("Invalid open-access link");
  const provenance = mergeProvenance([], args.provenance);
  const observation = provenance.find(p => p.provider === (args.openAccess?.provider ?? "openalex"))
    ?? provenance.find(p => p.provider === args.origin);
  const retrievedAt = args.openAccess?.retrievedAt ?? observation?.retrievedAt ?? Date.now();
  if (!Number.isFinite(retrievedAt) || retrievedAt < 0 || retrievedAt > Date.now() + 60_000) {
    throw new ConvexError("Invalid access observation time");
  }
  const openAccess = args.openAccess ? { ...args.openAccess, url: oaUrl!,
    provider: args.openAccess.provider ?? observation?.provider, retrievedAt } : undefined;
  const doi = validDoi(args.doi);
  if (args.doi?.trim() && !doi) throw new ConvexError("Invalid DOI");
  const externalId = args.externalId?.trim() || undefined;
  await prepareSourceScope(ctx, args.workspaceId, args.documentId);
  const existing = await findSource(ctx, { ...args, doi, externalId });
  const key = sourceKey(args.origin, externalId, doi);
  if (existing) {
    await ctx.db.patch(existing._id, {
      ...identityPatch({ ...existing, doi: doi ?? existing.doi,
        externalId: existing.externalId ?? (existing.origin === args.origin ? externalId : undefined) }),
      provenance: mergeProvenance(existing.provenance, provenance),
      openAccess: openAccess && (!existing.openAccess ||
        retrievedAt > (existing.openAccess.retrievedAt ?? existing.provenance?.find(p =>
          p.provider === (existing.openAccess?.provider ?? "openalex"))?.retrievedAt ?? 0)) ? openAccess : existing.openAccess,
      updatedAt: Date.now(),
    });
    // Preserve saved fields, including user corrections and deliberate blanks.
    return existing._id;
  }
  return await ctx.db.insert("researchSources", {
    workspaceId: args.workspaceId,
    documentId: args.documentId,
    userId: args.userId,
    title: args.title.trim().slice(0, 2000) || "(untitled)",
    url: safeWebUrl(args.url),
    content: args.content.slice(0, CONTENT_MAX_CHARS),
    authors: args.authors?.slice(0, 100).map(a => a.slice(0, 300)),
    year: args.year,
    doi,
    journal: args.journal?.slice(0, 2000),
    origin: args.origin ?? "manual",
    externalId,
    sourceKey: key,
    identityVersion: 1,
    provenance,
    openAccess,
    updatedAt: Date.now(),
  });
}

/** Bounded, resumable in-place upgrade. IDs and evidence references never change. */
export const backfillIdentifiers = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("researchSources").withIndex("by_creation_time")
      .paginate({ numItems: 50, cursor: cursor ?? null, maximumBytesRead: 1_000_000 });
    for (const row of page.page) {
      if (row.identityVersion !== 1) await ctx.db.patch(row._id, identityPatch(row));
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.researchSources.backfillIdentifiers, { cursor: page.continueCursor });
    return null;
  },
});

/** Fetch the saved selection even when it is outside the loaded source page. */
export const get = query({
  args: { sourceId: v.id("researchSources") },
  returns: v.union(v.null(), sourceShape),
  handler: async (ctx, { sourceId }) => {
    const source = await ctx.db.get(sourceId);
    if (!source) return null;
    await requireWorkspaceRole(ctx, source.workspaceId, "viewer");
    return toSource(source);
  },
});
