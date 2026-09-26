import { Presence } from "@convex-dev/presence";
import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { loadDocumentWithRole } from "./documents";

/**
 * Who else has a document open, via the presence component (room id =
 * the document's id). The API shape is what `usePresence` expects, but
 * the user always comes from auth: the client's `userId` is ignored.
 * The room token handed back is just the document id, so `list`
 * re-checks access on every read instead of trusting a bearer token.
 */
const presence = new Presence<Id<"documents">, Id<"users">>(
  components.presence,
);

export const heartbeat = mutation({
  args: {
    roomId: v.id("documents"),
    userId: v.string(),
    sessionId: v.string(),
    interval: v.number(),
  },
  handler: async (ctx, { roomId, sessionId, interval }) => {
    const doc = await loadDocumentWithRole(ctx, roomId, "viewer");
    const userId = (await getAuthUserId(ctx))!;
    // Prefix with the real user so a session can't collide across users.
    const { sessionToken } = await presence.heartbeat(
      ctx,
      doc._id,
      userId,
      `${userId}:${sessionId}`,
      interval,
    );
    return { roomToken: doc._id, sessionToken };
  },
});

export const list = query({
  args: { roomToken: v.id("documents") },
  handler: async (ctx, { roomToken }) => {
    // Silent like documents.get: [] when signed out, the doc is gone, or
    // access was revoked, so useQuery doesn't throw into the editor.
    const me = await getAuthUserId(ctx);
    if (me === null) return [];
    const doc = await loadDocumentWithRole(ctx, roomToken, "viewer").catch(
      () => null,
    );
    if (doc === null) return [];
    const online = await presence.listRoom(ctx, roomToken, true);
    return Promise.all(
      online
        .filter((p) => p.userId !== me)
        .map(async (p) => ({
          ...p,
          name: (await ctx.db.get(p.userId))?.name || "Collaborator",
        })),
    );
  },
});

// No auth here: the tab-close beacon can't send it. The session token
// is a secret only the owning tab holds.
export const disconnect = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    await presence.disconnect(ctx, sessionToken);
  },
});

/**
 * Live cursors: one row per (document, user), overwritten as the caret
 * moves, so rows never pile up (several tabs of one user share it, last
 * move wins). Positions refer to the prosemirror-sync `version`; the
 * client draws them only when its own copy is at that version.
 */
export const setCursor = mutation({
  args: {
    documentId: v.id("documents"),
    anchor: v.number(),
    head: v.number(),
    version: v.number(),
  },
  handler: async (ctx, { documentId, ...pos }) => {
    await loadDocumentWithRole(ctx, documentId, "viewer");
    const userId = (await getAuthUserId(ctx))!;
    const row = await ctx.db
      .query("cursors")
      .withIndex("by_documentId_and_userId", (q) =>
        q.eq("documentId", documentId).eq("userId", userId),
      )
      .unique();
    const updatedAt = Date.now();
    if (row) await ctx.db.patch(row._id, { ...pos, updatedAt });
    else await ctx.db.insert("cursors", { documentId, userId, ...pos, updatedAt });
  },
});

export const cursors = query({
  args: { documentId: v.id("documents") },
  handler: async (ctx, { documentId }) => {
    // Silent like `list`. Only users online in the presence room count,
    // which also hides the rows of people who left.
    const me = await getAuthUserId(ctx);
    if (me === null) return [];
    const doc = await loadDocumentWithRole(ctx, documentId, "viewer").catch(
      () => null,
    );
    if (doc === null) return [];
    // One point read per online user (listRoom caps at 104), so stale
    // rows of people who left are never read.
    const online = await presence.listRoom(ctx, documentId, true);
    const rows = await Promise.all(
      online
        .filter((p) => p.userId !== me)
        .map(async ({ userId }) => {
          const row = await ctx.db
            .query("cursors")
            .withIndex("by_documentId_and_userId", (q) =>
              q.eq("documentId", documentId).eq("userId", userId),
            )
            .unique();
          if (row === null) return null;
          const { anchor, head, version } = row;
          const name = (await ctx.db.get(userId))?.name || "Collaborator";
          return { userId, anchor, head, version, name };
        }),
    );
    return rows.filter((r) => r !== null);
  },
});

/** Daily cron: drop cursors idle for a day. Batches + reschedules itself. */
export const purgeCursors = internalMutation({
  args: {},
  handler: async (ctx) => {
    const stale = await ctx.db
      .query("cursors")
      .withIndex("by_updatedAt", (q) => q.lt("updatedAt", Date.now() - 86_400_000))
      .take(500);
    for (const row of stale) await ctx.db.delete(row._id);
    if (stale.length === 500) {
      await ctx.scheduler.runAfter(0, internal.presence.purgeCursors, {});
    }
  },
});
