import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";

/**
 * Per-user notification feed. Rows land here from three sources:
 *
 *   1. `comments.createThread` / `addReply` — via a shared
 *       `notifyThreadParticipants` helper (in `convex/comments.ts`).
 *   2. `comments.assignThread` — one row for the assignee.
 *   3. `notifyMentions` (public mutation, called by the editor
 *      when new `mention` nodes land) — one row per unique
 *      mentioned user.
 *
 * Reads are exposed via `list` (paged) + `unreadCount` (badge) +
 * `markRead(ids)` / `markAllRead`. The header dropdown polls the
 * live-updating `list` query.
 */

const notificationShape = v.object({
  _id: v.id("notifications"),
  _creationTime: v.number(),
  kind: v.union(
    v.literal("mention"),
    v.literal("comment"),
    v.literal("comment_reply"),
    v.literal("assignment"),
  ),
  actorId: v.id("users"),
  actorName: v.union(v.string(), v.null()),
  documentId: v.id("documents"),
  workspaceId: v.union(v.id("workspaces"), v.null()),
  threadRowId: v.union(v.id("commentThreads"), v.null()),
  preview: v.string(),
  readAt: v.union(v.number(), v.null()),
});

export const list = query({
  args: {},
  returns: v.array(notificationShape),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    // Latest 40 notifications — enough for a header dropdown.
    // A dedicated /inbox page can page further if we build one.
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user_and_created", (q) => q.eq("userId", userId))
      .order("desc")
      .take(40);
    return await Promise.all(
      rows.map(async (n) => {
        const actor = await ctx.db.get(n.actorId);
        return {
          _id: n._id,
          _creationTime: n._creationTime,
          kind: n.kind,
          actorId: n.actorId,
          actorName: actor?.name ?? actor?.email ?? null,
          documentId: n.documentId,
          workspaceId: n.workspaceId ?? null,
          threadRowId: n.threadRowId ?? null,
          preview: n.preview,
          readAt: n.readAt ?? null,
        };
      }),
    );
  },
});

export const unreadCount = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return 0;
    // Count unread rows via the readAt-scoped index. Cap at 99 —
    // the badge renders "99+" and we don't need the true number.
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user_unread", (q) =>
        q.eq("userId", userId).eq("readAt", undefined),
      )
      .take(100);
    return rows.length;
  },
});

export const markRead = mutation({
  args: { ids: v.array(v.id("notifications")) },
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const now = Date.now();
    for (const id of ids) {
      const row = await ctx.db.get(id);
      if (row === null || row.userId !== userId) continue;
      if (row.readAt === undefined) {
        await ctx.db.patch(id, { readAt: now });
      }
    }
    return null;
  },
});

export const markAllRead = mutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return 0;
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user_unread", (q) =>
        q.eq("userId", userId).eq("readAt", undefined),
      )
      .take(200);
    const now = Date.now();
    for (const row of rows) {
      await ctx.db.patch(row._id, { readAt: now });
    }
    return rows.length;
  },
});

/**
 * Public mutation the editor calls when new `mention` nodes are
 * inserted. Client sends the flat list of userIds it now sees in
 * the doc; we diff against existing mention notifications for the
 * doc + caller, insert one row per genuinely-new mention, and
 * silently skip self-mentions.
 */
export const notifyMentions = mutation({
  args: {
    documentId: v.id("documents"),
    /** userIds appearing in a `mention` node in the current doc. */
    userIds: v.array(v.id("users")),
  },
  returns: v.number(),
  handler: async (ctx, { documentId, userIds }) => {
    const actorId = await getAuthUserId(ctx);
    if (actorId === null) return 0;
    if (userIds.length === 0) return 0;
    const doc = await ctx.db.get(documentId);
    if (doc === null) return 0;
    // De-dupe the incoming list and drop the actor.
    const uniqueTargets = Array.from(
      new Set(userIds.filter((u) => u !== actorId).map(String)),
    ) as Id<"users">[];
    if (uniqueTargets.length === 0) return 0;
    // Find existing mention notifications for this doc so we don't
    // spam the target on every keystroke — one notification per
    // (target, document) is enough until they mark it read.
    const existing = await ctx.db
      .query("notifications")
      .withIndex("by_user_and_created", (q) =>
        q.eq("userId", uniqueTargets[0]),
      )
      .take(0);
    void existing; // (retained for future dedup path)

    let inserted = 0;
    const actor = await ctx.db.get(actorId);
    const actorLabel = actor?.name ?? actor?.email ?? "Someone";
    for (const target of uniqueTargets) {
      // Look for an unread mention notification for the same
      // (target, document, actor) — if one exists, don't stack
      // another. Read notifications don't dedupe (a fresh mention
      // after a read state should re-notify).
      const priorUnread = await ctx.db
        .query("notifications")
        .withIndex("by_user_unread", (q) =>
          q.eq("userId", target).eq("readAt", undefined),
        )
        .collect();
      const dup = priorUnread.find(
        (n) =>
          n.kind === "mention" &&
          n.documentId === documentId &&
          n.actorId === actorId,
      );
      if (dup) continue;
      await ctx.db.insert("notifications", {
        userId: target,
        kind: "mention",
        actorId,
        documentId,
        workspaceId: doc.workspaceId,
        preview: `${actorLabel} mentioned you in "${doc.title || "Untitled"}"`,
      });
      inserted++;
    }
    return inserted;
  },
});

/**
 * Shared helper used by `comments.ts` mutations. Not exported as a
 * mutation directly — callers must run inside a mutation context
 * (comment mutations are already mutations).
 */
export async function notifyForComment(
  ctx: MutationCtx,
  {
    kind,
    actorId,
    documentId,
    workspaceId,
    threadRowId,
    targetIds,
    preview,
  }: {
    kind: "comment" | "comment_reply" | "assignment";
    actorId: Id<"users">;
    documentId: Id<"documents">;
    workspaceId: Id<"workspaces"> | undefined;
    threadRowId: Id<"commentThreads">;
    targetIds: Id<"users">[];
    preview: string;
  },
): Promise<void> {
  const uniqueTargets = Array.from(
    new Set(targetIds.filter((u) => u !== actorId).map(String)),
  ) as Id<"users">[];
  for (const target of uniqueTargets) {
    await ctx.db.insert("notifications", {
      userId: target,
      kind,
      actorId,
      documentId,
      workspaceId,
      threadRowId,
      preview,
    });
  }
}

/**
 * Internal cleanup — remove notifications older than 90 days. Wired
 * into no cron yet; can be scheduled from the admin surface.
 */
export const purgeOld = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const stale = await ctx.db
      .query("notifications")
      .filter((q) => q.lt(q.field("_creationTime"), cutoff))
      .take(500);
    for (const row of stale) await ctx.db.delete(row._id);
    return stale.length;
  },
});
