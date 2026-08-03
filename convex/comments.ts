import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { loadDocumentWithRole } from "./documents";

/**
 * Comment threads. Each thread lives here (bodies + author metadata
 * + resolve flag) and is anchored in the doc via a ProseMirror
 * `comment` mark carrying the same `threadId`. Multiple ranges can
 * point at the same thread (e.g. after a copy-paste); resolving the
 * thread hides every anchor in one shot.
 */

const messageShape = v.object({
  authorId: v.id("users"),
  body: v.string(),
  createdAt: v.number(),
});

const threadShape = v.object({
  _id: v.id("commentThreads"),
  _creationTime: v.number(),
  documentId: v.id("documents"),
  threadId: v.string(),
  createdBy: v.id("users"),
  createdAt: v.number(),
  resolvedAt: v.optional(v.number()),
  resolvedBy: v.optional(v.id("users")),
  quote: v.optional(v.string()),
  messages: v.array(messageShape),
});

export const listForDocument = query({
  args: { documentId: v.id("documents") },
  returns: v.array(threadShape),
  handler: async (ctx, { documentId }) => {
    // Any viewer of the doc can read comment threads.
    await loadDocumentWithRole(ctx, documentId, "viewer");
    const rows = await ctx.db
      .query("commentThreads")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect();
    return rows.map(threadRowShape);
  },
});

export const createThread = mutation({
  args: {
    documentId: v.id("documents"),
    threadId: v.string(),
    body: v.string(),
    quote: v.optional(v.string()),
  },
  returns: v.id("commentThreads"),
  handler: async (ctx, { documentId, threadId, body, quote }) => {
    const doc = await loadDocumentWithRole(ctx, documentId, "editor");
    const userId = await requireUserId(ctx);
    const now = Date.now();
    const id = await ctx.db.insert("commentThreads", {
      workspaceId: doc.workspaceId,
      documentId,
      threadId,
      createdBy: userId,
      createdAt: now,
      quote,
      messages: [{ authorId: userId, body, createdAt: now }],
    });
    return id;
  },
});

export const addReply = mutation({
  args: {
    threadRowId: v.id("commentThreads"),
    body: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { threadRowId, body }) => {
    const thread = await ctx.db.get(threadRowId);
    if (thread === null) throw new Error("Thread not found");
    await loadDocumentWithRole(ctx, thread.documentId, "editor");
    const userId = await requireUserId(ctx);
    await ctx.db.patch(threadRowId, {
      messages: [
        ...thread.messages,
        { authorId: userId, body, createdAt: Date.now() },
      ],
    });
    return null;
  },
});

export const resolveThread = mutation({
  args: { threadRowId: v.id("commentThreads") },
  returns: v.null(),
  handler: async (ctx, { threadRowId }) => {
    const thread = await ctx.db.get(threadRowId);
    if (thread === null) throw new Error("Thread not found");
    await loadDocumentWithRole(ctx, thread.documentId, "editor");
    const userId = await requireUserId(ctx);
    await ctx.db.patch(threadRowId, {
      resolvedAt: Date.now(),
      resolvedBy: userId,
    });
    return null;
  },
});

export const reopenThread = mutation({
  args: { threadRowId: v.id("commentThreads") },
  returns: v.null(),
  handler: async (ctx, { threadRowId }) => {
    const thread = await ctx.db.get(threadRowId);
    if (thread === null) throw new Error("Thread not found");
    await loadDocumentWithRole(ctx, thread.documentId, "editor");
    await ctx.db.patch(threadRowId, {
      resolvedAt: undefined,
      resolvedBy: undefined,
    });
    return null;
  },
});

export const deleteThread = mutation({
  args: { threadRowId: v.id("commentThreads") },
  returns: v.null(),
  handler: async (ctx, { threadRowId }) => {
    const thread = await ctx.db.get(threadRowId);
    if (thread === null) throw new Error("Thread not found");
    await loadDocumentWithRole(ctx, thread.documentId, "editor");
    await ctx.db.delete(threadRowId);
    return null;
  },
});

async function requireUserId(
  ctx: import("./_generated/server").MutationCtx,
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not authenticated");
  return userId;
}

function threadRowShape(row: {
  _id: Id<"commentThreads">;
  _creationTime: number;
  documentId: Id<"documents">;
  threadId: string;
  createdBy: Id<"users">;
  createdAt: number;
  resolvedAt?: number;
  resolvedBy?: Id<"users">;
  quote?: string;
  messages: Array<{ authorId: Id<"users">; body: string; createdAt: number }>;
}) {
  return {
    _id: row._id,
    _creationTime: row._creationTime,
    documentId: row.documentId,
    threadId: row.threadId,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    resolvedBy: row.resolvedBy,
    quote: row.quote,
    messages: row.messages,
  };
}
