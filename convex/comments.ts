import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { loadDocumentWithRole } from "./documents";
import { parseMentionRefs } from "./mentionRefs";
import { notifyForComment, notifyForCommentMention } from "./notifications";
import { resolveEffectiveWorkspaceRole } from "./workspaces";

/**
 * Comment threads. Each thread lives here (bodies + author metadata
 * + resolve flag + optional assignee) and is anchored in the doc
 * via a ProseMirror `comment` mark carrying the same `threadId`.
 * Multiple ranges can point at the same thread (e.g. after a copy-
 * paste); resolving the thread hides every anchor in one shot.
 *
 * All mutations that touch a thread fan out notifications via the
 * `notifyForComment` helper — the header dropdown surfaces them.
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
  assignedTo: v.optional(v.id("users")),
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
      .take(500);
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
    // New-thread fan-out targets: doc owner + every workspace admin.
    // We deliberately DON'T fan out to the whole workspace roster
    // on every comment — a 50-person workspace with 100 daily
    // comments would burn 5k notification writes and swamp
    // everyone's inbox with threads they're not part of. Interested
    // parties can watch the doc via later replies (which notify
    // participants directly) or subscribe explicitly once a
    // per-doc watcher table lands.
    const targets = await newThreadTargets(ctx, doc);
    await notifyForComment(ctx, {
      kind: "comment",
      actorId: userId,
      documentId,
      workspaceId: doc.workspaceId,
      threadRowId: id,
      targetIds: targets,
      preview: buildPreview(body, `commented in "${doc.title || "Untitled"}"`),
    });
    // Fan `@mention` notifications for users tagged inside the
    // comment body itself. Bodies use `@[Name](userId)` markers
    // (see extractBodyMentions) — those users get an extra
    // `mention`-kind notification on top of any comment fan-out.
    await notifyBodyMentions(ctx, {
      body,
      doc,
      actorId: userId,
      threadRowId: id,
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
    if (thread === null) throw new ConvexError("Thread not found");
    const doc = await loadDocumentWithRole(ctx, thread.documentId, "editor");
    const userId = await requireUserId(ctx);
    await ctx.db.patch(threadRowId, {
      messages: [
        ...thread.messages,
        { authorId: userId, body, createdAt: Date.now() },
      ],
    });
    // Notify thread participants: original author + every prior
    // message's author + the assignee, minus the current user.
    const participants = new Set<string>();
    participants.add(String(thread.createdBy));
    for (const m of thread.messages) participants.add(String(m.authorId));
    if (thread.assignedTo) participants.add(String(thread.assignedTo));
    await notifyForComment(ctx, {
      kind: "comment_reply",
      actorId: userId,
      documentId: thread.documentId,
      workspaceId: doc.workspaceId,
      threadRowId,
      targetIds: Array.from(participants) as Id<"users">[],
      preview: buildPreview(body, `replied in "${doc.title || "Untitled"}"`),
    });
    await notifyBodyMentions(ctx, {
      body,
      doc,
      actorId: userId,
      threadRowId,
    });
    return null;
  },
});

export const assignThread = mutation({
  args: {
    threadRowId: v.id("commentThreads"),
    /** null clears the assignment; otherwise a workspace member. */
    assigneeId: v.union(v.id("users"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { threadRowId, assigneeId }) => {
    const thread = await ctx.db.get(threadRowId);
    if (thread === null) throw new ConvexError("Thread not found");
    const doc = await loadDocumentWithRole(ctx, thread.documentId, "editor");
    const userId = await requireUserId(ctx);
    if (assigneeId !== null) {
      const hasAccess =
        doc.workspaceId === undefined
          ? assigneeId === doc.userId
          : (await resolveEffectiveWorkspaceRole(
              ctx,
              doc.workspaceId,
              assigneeId,
            )) !== null;
      if (!hasAccess) {
        throw new ConvexError("Assignee doesn't have access to this document");
      }
    }
    await ctx.db.patch(threadRowId, {
      assignedTo: assigneeId ?? undefined,
    });
    if (assigneeId && assigneeId !== userId) {
      await notifyForComment(ctx, {
        kind: "assignment",
        actorId: userId,
        documentId: thread.documentId,
        workspaceId: doc.workspaceId,
        threadRowId,
        targetIds: [assigneeId],
        preview: `You were assigned a comment in "${doc.title || "Untitled"}"`,
      });
    }
    return null;
  },
});

export const resolveThread = mutation({
  args: { threadRowId: v.id("commentThreads") },
  returns: v.null(),
  handler: async (ctx, { threadRowId }) => {
    const thread = await ctx.db.get(threadRowId);
    if (thread === null) throw new ConvexError("Thread not found");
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
    if (thread === null) throw new ConvexError("Thread not found");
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
    if (thread === null) throw new ConvexError("Thread not found");
    await loadDocumentWithRole(ctx, thread.documentId, "editor");
    await ctx.db.delete(threadRowId);
    return null;
  },
});

async function requireUserId(
  ctx: import("./_generated/server").MutationCtx,
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Not authenticated");
  return userId;
}

/**
 * Return the targets for a NEW-thread notification: the doc owner
 * (so untouched authors still see comments on their work) plus any
 * workspace admins (they curate the workspace and typically want
 * comment visibility). Bounded at 20 to cap fan-out even in a
 * huge workspace.
 *
 * For legacy user-owned documents (no workspaceId), returns just
 * the owner.
 */
async function newThreadTargets(
  ctx: import("./_generated/server").MutationCtx,
  doc: Doc<"documents">,
): Promise<Id<"users">[]> {
  if (doc.workspaceId === undefined) return [doc.userId];
  const members = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", doc.workspaceId!))
    .take(200);
  const admins = members.filter((m) => m.role === "admin");
  const targetSet = new Set<string>();
  targetSet.add(String(doc.userId));
  for (const a of admins) targetSet.add(String(a.userId));
  return Array.from(targetSet).slice(0, 20) as Id<"users">[];
}

/**
 * Fan `mention`-kind notifications for every `@[Name](userId)`
 * token in a comment body. Runs alongside the primary comment /
 * reply notification so a mentioned user sees an explicit
 * `mention` row even if they're not otherwise a thread
 * participant.
 *
 * Validates userIds via `ctx.db.normalizeId("users", ...)` BEFORE
 * hitting `getMembership` — a hand-crafted body like `@[X](bad)`
 * would otherwise throw at the index-lookup validator, rolling
 * back the entire `createThread`/`addReply` mutation (DoS vector
 * flagged by the review).
 *
 * Dedupes against unread notifications for the same
 * (target, threadRowId, actor) so replying repeatedly with the
 * same mention doesn't stack duplicates in the target's inbox.
 */
async function notifyBodyMentions(
  ctx: import("./_generated/server").MutationCtx,
  {
    body,
    doc,
    actorId,
    threadRowId,
  }: {
    body: string;
    doc: Doc<"documents">;
    actorId: Id<"users">;
    threadRowId: Id<"commentThreads">;
  },
): Promise<void> {
  const refs = parseMentionRefs(body);
  if (refs.length === 0) return;
  // Normalize + validate ids FIRST so malformed strings can't
  // reach getMembership (which throws at the index-lookup
  // validator, rolling back the caller's mutation).
  const uniqueIds = Array.from(new Set(refs.map((r) => r.userId)));
  const validIds: Id<"users">[] = [];
  for (const raw of uniqueIds) {
    const normalized = ctx.db.normalizeId("users", raw);
    if (normalized !== null) validIds.push(normalized);
  }
  if (validIds.length === 0) return;

  // Intersect against workspace membership so an @-mention pointing
  // at a non-member (imported doc, deleted user, spoofed id)
  // can't fire a stray notification. Legacy user-owned docs only
  // notify the owner.
  let targets: Id<"users">[] = [];
  if (doc.workspaceId === undefined) {
    targets = validIds.filter((u) => u === doc.userId);
  } else {
    const workspaceId = doc.workspaceId;
    const memberships = await Promise.all(
      validIds.map((u) => resolveEffectiveWorkspaceRole(ctx, workspaceId, u)),
    );
    targets = validIds.filter((_, i) => memberships[i] !== null);
  }
  if (targets.length === 0) return;
  const actor = await ctx.db.get(actorId);
  const actorLabel = actor?.name ?? actor?.email ?? "Someone";
  await notifyForCommentMention(ctx, {
    actorId,
    documentId: doc._id,
    workspaceId: doc.workspaceId,
    threadRowId,
    targetIds: targets,
    preview: `${actorLabel} mentioned you in a comment on "${doc.title || "Untitled"}"`,
  });
}

function buildPreview(body: string, action: string): string {
  const clean = body.replace(/\s+/g, " ").trim();
  const snippet =
    clean.length > 80 ? `${clean.slice(0, 77)}…` : clean;
  return `${action}: “${snippet}”`;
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
  assignedTo?: Id<"users">;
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
    assignedTo: row.assignedTo,
    messages: row.messages,
  };
}
