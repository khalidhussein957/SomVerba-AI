import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { deleteAllVersions, maybeAutoSnapshot } from "./versions";

/**
 * User-owned documents backing the Tiptap editor. Every read + write
 * checks ownership so a signed-in user can't reach another user's rows.
 */

const EMPTY_DOC = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph" }],
});

async function requireUser(ctx: QueryCtx | MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not authenticated");
  return userId;
}

async function loadOwned(
  ctx: QueryCtx | MutationCtx,
  docId: Id<"documents">,
): Promise<Doc<"documents">> {
  const doc = await ctx.db.get(docId);
  if (doc === null) throw new Error("Document not found");
  const userId = await requireUser(ctx);
  if (doc.userId !== userId) throw new Error("Not authorized");
  return doc;
}

const summaryShape = v.object({
  _id: v.id("documents"),
  _creationTime: v.number(),
  title: v.string(),
  updatedAt: v.number(),
});

const fullShape = v.object({
  _id: v.id("documents"),
  _creationTime: v.number(),
  title: v.string(),
  contentJson: v.string(),
  updatedAt: v.number(),
});

export const list = query({
  args: {},
  returns: v.array(summaryShape),
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const rows = await ctx.db
      .query("documents")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
      .order("desc")
      .take(100);
    return rows.map((r) => ({
      _id: r._id,
      _creationTime: r._creationTime,
      title: r.title,
      updatedAt: r.updatedAt,
    }));
  },
});

export const get = query({
  args: { id: v.id("documents") },
  returns: v.union(v.null(), fullShape),
  handler: async (ctx, { id }) => {
    // Return null (not throw) when unauthenticated so the editor page can
    // redirect gracefully without a 500.
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const doc = await ctx.db.get(id);
    if (doc === null || doc.userId !== userId) return null;
    return {
      _id: doc._id,
      _creationTime: doc._creationTime,
      title: doc.title,
      contentJson: doc.contentJson,
      updatedAt: doc.updatedAt,
    };
  },
});

export const create = mutation({
  args: { title: v.optional(v.string()) },
  returns: v.id("documents"),
  handler: async (ctx, { title }) => {
    const userId = await requireUser(ctx);
    const now = Date.now();
    return await ctx.db.insert("documents", {
      userId,
      title: title?.trim() || "Untitled",
      contentJson: EMPTY_DOC,
      updatedAt: now,
    });
  },
});

export const updateContent = mutation({
  args: {
    id: v.id("documents"),
    title: v.optional(v.string()),
    contentJson: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { id, title, contentJson }) => {
    const doc = await loadOwned(ctx, id);
    // Take an autosnapshot BEFORE patching so the version captures the
    // "old" state (i.e. restoring the version rolls back to what the
    // doc looked like before this edit). Throttled inside the helper.
    // Wrapped in try/catch so a snapshot failure (e.g. transient
    // storage error) never blocks the user's edit from persisting —
    // the edit itself is the priority; version history is best-effort.
    if (contentJson !== undefined) {
      try {
        await maybeAutoSnapshot(ctx, doc, contentJson);
      } catch (err) {
        console.error("Autosnapshot failed (edit will still save):", err);
      }
    }
    const patch: Partial<Doc<"documents">> = { updatedAt: Date.now() };
    if (title !== undefined) patch.title = title.trim() || "Untitled";
    if (contentJson !== undefined) patch.contentJson = contentJson;
    await ctx.db.patch(doc._id, patch);
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const doc = await loadOwned(ctx, id);
    // Clean up dependent version rows first so we don't orphan them.
    await deleteAllVersions(ctx, doc._id);
    await ctx.db.delete(doc._id);
    return null;
  },
});
