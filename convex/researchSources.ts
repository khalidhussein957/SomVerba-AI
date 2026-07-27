import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getMembership, roleAtLeast } from "./workspaces";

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
  updatedAt: v.number(),
});

async function requireWorkspaceAccess(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
  minimum: "viewer" | "editor" | "admin",
) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not authenticated");
  const membership = await getMembership(ctx, workspaceId, userId);
  if (membership === null) throw new Error("Not authorized");
  if (!roleAtLeast(membership.role, minimum)) {
    throw new Error(`Requires ${minimum} role`);
  }
  return userId;
}

export const listForWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(sourceShape),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceAccess(ctx, workspaceId, "viewer");
    // Cap at 200 so a very research-heavy workspace can't blow up
    // the prompt-injection helper that consumes this list.
    const rows = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(200);
    return rows.map((r) => ({
      _id: r._id,
      _creationTime: r._creationTime,
      workspaceId: r.workspaceId,
      documentId: r.documentId,
      title: r.title,
      url: r.url,
      content: r.content,
      updatedAt: r.updatedAt,
    }));
  },
});

export const listForDocument = query({
  args: { documentId: v.id("documents") },
  returns: v.array(sourceShape),
  handler: async (ctx, { documentId }) => {
    const doc = await ctx.db.get(documentId);
    if (doc === null) throw new Error("Document not found");
    if (doc.workspaceId === undefined) {
      const userId = await getAuthUserId(ctx);
      if (userId === null || userId !== doc.userId) {
        throw new Error("Not authorized");
      }
    } else {
      await requireWorkspaceAccess(ctx, doc.workspaceId, "viewer");
    }
    const rows = await ctx.db
      .query("researchSources")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .take(100);
    return rows.map((r) => ({
      _id: r._id,
      _creationTime: r._creationTime,
      workspaceId: r.workspaceId,
      documentId: r.documentId,
      title: r.title,
      url: r.url,
      content: r.content,
      updatedAt: r.updatedAt,
    }));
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
    const userId = await requireWorkspaceAccess(
      ctx,
      args.workspaceId,
      "editor",
    );
    if (args.title.trim().length === 0) throw new Error("Title required");
    if (args.content.length > CONTENT_MAX_CHARS) {
      throw new Error(
        `Content too long (${CONTENT_MAX_CHARS} chars max — truncate before saving)`,
      );
    }
    // If a documentId is passed it must belong to the same workspace.
    if (args.documentId !== undefined) {
      const doc = await ctx.db.get(args.documentId);
      if (doc === null || doc.workspaceId !== args.workspaceId) {
        throw new Error("Document not in that workspace");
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
    if (row === null) throw new Error("Source not found");
    await requireWorkspaceAccess(ctx, row.workspaceId, "editor");
    await ctx.db.delete(id);
    return null;
  },
});
