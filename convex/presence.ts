import { Presence } from "@convex-dev/presence";
import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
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
