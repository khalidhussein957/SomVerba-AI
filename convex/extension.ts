import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  type QueryCtx,
} from "./_generated/server";
import { rateLimiter } from "./rateLimiter";

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30;

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashToken(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** Owner of a live token, or null if unknown/expired. */
async function tokenOwner(
  ctx: QueryCtx,
  token: string,
  now: number,
): Promise<Id<"users"> | null> {
  const tokenHash = await hashToken(token);
  const row = await ctx.db
    .query("extensionTokens")
    .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  return row === null || row.expiresAt < now ? null : row.userId;
}

export const mintForCurrentUser = mutation({
  args: {},
  returns: v.object({ token: v.string(), expiresAt: v.number() }),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    await rateLimiter.limit(ctx, "mintExtensionToken", {
      key: userId,
      throws: true,
    });
    const token = randomToken();
    const tokenHash = await hashToken(token);
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    await ctx.db.insert("extensionTokens", { userId, tokenHash, expiresAt });
    return { token, expiresAt };
  },
});

// A (read-only) mutation rather than a query so expiry is checked against
// the server clock: queries can't read Date.now(), and a client-supplied
// `now` would let a caller keep using an expired token.
export const userForExtensionToken = mutation({
  args: { token: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("users"),
      name: v.union(v.string(), v.null()),
      email: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { token }) => {
    const userId = await tokenOwner(ctx, token, Date.now());
    if (userId === null) return null;
    const user = (await ctx.db.get(userId)) as Doc<"users"> | null;
    if (user === null) return null;
    return {
      _id: user._id,
      name: user.name ?? null,
      email: user.email ?? null,
    };
  },
});

export const revokeToken = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, { token }) => {
    const tokenHash = await hashToken(token);
    const row = await ctx.db
      .query("extensionTokens")
      .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (row !== null) {
      await ctx.db.delete(row._id);
    }
    return null;
  },
});

export const revokeAllForCurrentUser = mutation({
  args: {},
  returns: v.object({ revoked: v.number() }),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return { revoked: 0 };
    const rows = await ctx.db
      .query("extensionTokens")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(200);
    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
    if (rows.length === 200) {
      await ctx.scheduler.runAfter(0, internal.extension.deleteMoreForUser, {
        userId,
      });
    }
    return { revoked: rows.length };
  },
});

/**
 * Internal-only: resolve an extension token to a user id, or null if the
 * token is unknown or expired. Used by AI actions to authenticate the
 * extension without going through the browser session.
 */
export const getUserIdByToken = internalQuery({
  args: { token: v.string(), now: v.number() },
  returns: v.union(v.null(), v.id("users")),
  handler: async (ctx, { token, now }) => tokenOwner(ctx, token, now),
});

/**
 * The popup's chat: the token owner's most recent conversation (or a
 * new one when `fresh` or none exists) plus its last 50 turns. Replies
 * stream through /ai/chat/stream with the same token. Null for a bad
 * token. A mutation for the server clock, like userForExtensionToken.
 */
export const chatConversation = mutation({
  args: { token: v.string(), fresh: v.optional(v.boolean()) },
  returns: v.union(
    v.null(),
    v.object({
      conversationId: v.id("conversations"),
      messages: v.array(
        v.object({
          role: v.union(v.literal("user"), v.literal("assistant")),
          content: v.string(),
        }),
      ),
    }),
  ),
  handler: async (ctx, { token, fresh }) => {
    const userId = await tokenOwner(ctx, token, Date.now());
    if (userId === null) return null;
    const latest = fresh
      ? null
      : await ctx.db
          .query("conversations")
          .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
          .order("desc")
          .first();
    const conversationId =
      latest?._id ??
      (await ctx.db.insert("conversations", {
        userId,
        title: "Extension chat",
        updatedAt: Date.now(),
      }));
    const rows = await ctx.db
      .query("chatMessages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", conversationId),
      )
      .order("desc")
      .take(50);
    return {
      conversationId,
      messages: rows
        .reverse()
        .map((r) => ({ role: r.role, content: r.content })),
    };
  },
});

export const deleteMoreForUser = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const rows = await ctx.db
      .query("extensionTokens")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(200);
    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
    if (rows.length === 200) {
      await ctx.scheduler.runAfter(0, internal.extension.deleteMoreForUser, {
        userId,
      });
    }
    return null;
  },
});


/** Daily cron: delete expired tokens in batches, rescheduling until done. */
export const purgeExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("extensionTokens")
      .withIndex("by_expires", (q) => q.lt("expiresAt", Date.now()))
      .take(200);
    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
    if (rows.length === 200) {
      await ctx.scheduler.runAfter(0, internal.extension.purgeExpired, {});
    }
    return null;
  },
});
