import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";

/**
 * AI Assistant chat. Two tables:
 *   - `conversations` — one row per chat thread, indexed by user+time
 *   - `chatMessages`  — one row per turn, indexed by conversation+time
 *
 * The assistant reply is produced by `convex/ai/chat.ts` (Node action);
 * this file handles the CRUD + ownership. Keeping the storage separate
 * from the action means the schema stays free of "use node" and each
 * mutation is transactional.
 */

const messageShape = v.object({
  requestId: v.optional(v.string()),
  _id: v.id("chatMessages"),
  _creationTime: v.number(),
  role: v.union(v.literal("user"), v.literal("assistant")),
  content: v.string(),
  model: v.optional(v.string()),
});

const conversationShape = v.object({
  _id: v.id("conversations"),
  _creationTime: v.number(),
  title: v.string(),
  updatedAt: v.number(),
});

async function requireUser(
  ctx: QueryCtx | MutationCtx,
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Not authenticated");
  return userId;
}

async function loadOwnedConversation(
  ctx: QueryCtx | MutationCtx,
  id: Id<"conversations">,
): Promise<Doc<"conversations">> {
  const row = await ctx.db.get(id);
  if (row === null) throw new ConvexError("Conversation not found");
  const userId = await requireUser(ctx);
  if (row.userId !== userId) throw new ConvexError("Not authorized");
  return row;
}

// ─── Queries ─────────────────────────────────────────────────────────

export const listConversations = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(conversationShape),
  handler: async (ctx, { paginationOpts }) => {
    const userId = await requireUser(ctx);
    const result = await ctx.db
      .query("conversations")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...result,
      page: result.page.map((r) => ({
        _id: r._id,
        _creationTime: r._creationTime,
        title: r.title,
        updatedAt: r.updatedAt,
      })),
    };
  },
});

/** Newest first; the chat pane reverses each load and pages backwards. */
export const listMessages = query({
  args: {
    conversationId: v.id("conversations"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(messageShape),
  handler: async (ctx, { conversationId, paginationOpts }) => {
    await loadOwnedConversation(ctx, conversationId);
    const result = await ctx.db
      .query("chatMessages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", conversationId),
      )
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...result,
      page: result.page.map((r) => ({
        _id: r._id,
        _creationTime: r._creationTime,
        role: r.role,
        content: r.content,
        model: r.model,
        requestId: r.requestId,
      })),
    };
  },
});

// ─── Mutations ───────────────────────────────────────────────────────

export const createConversation = mutation({
  args: { title: v.optional(v.string()) },
  returns: v.id("conversations"),
  handler: async (ctx, { title }) => {
    const userId = await requireUser(ctx);
    const now = Date.now();
    return await ctx.db.insert("conversations", {
      userId,
      title: title?.trim() || "New chat",
      updatedAt: now,
    });
  },
});

export const renameConversation = mutation({
  args: { conversationId: v.id("conversations"), title: v.string() },
  returns: v.null(),
  handler: async (ctx, { conversationId, title }) => {
    const conv = await loadOwnedConversation(ctx, conversationId);
    const trimmed = title.trim() || "New chat";
    await ctx.db.patch(conv._id, { title: trimmed, updatedAt: Date.now() });
    return null;
  },
});

export const deleteConversation = mutation({
  args: { conversationId: v.id("conversations") },
  returns: v.null(),
  handler: async (ctx, { conversationId }) => {
    const conv = await loadOwnedConversation(ctx, conversationId);
    // Delete every message row first so we don't orphan them.
    const messages = await ctx.db
      .query("chatMessages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conv._id))
      .collect();
    for (const m of messages) await ctx.db.delete(m._id);
    await ctx.db.delete(conv._id);
    return null;
  },
});

/**
 * Append a user message. Internal — only the chat action calls this,
 * right before it invokes the AI provider. Ownership is enforced by
 * passing the caller's userId (already verified by the action) rather
 * than re-checking via getAuthUserId, since Node actions run in a
 * different auth context than mutations.
 */
export const appendUserMessage = internalMutation({
  args: {
    conversationId: v.id("conversations"),
    userId: v.id("users"),
    content: v.string(),
  },
  returns: v.id("chatMessages"),
  handler: async (ctx, { conversationId, userId, content }) => {
    const conv = await ctx.db.get(conversationId);
    if (conv === null) throw new ConvexError("Conversation not found");
    if (conv.userId !== userId) throw new ConvexError("Not authorized");
    const trimmed = content.trim();
    if (trimmed.length === 0) throw new ConvexError("Message is empty");
    if (trimmed.length > 10_000) {
      throw new ConvexError("Message too long (10k char cap)");
    }
    const id = await ctx.db.insert("chatMessages", {
      conversationId: conv._id,
      userId: conv.userId,
      role: "user",
      content: trimmed,
    });
    // Bump updatedAt so the conversation floats to the top of the list.
    await ctx.db.patch(conv._id, { updatedAt: Date.now() });
    return id;
  },
});

/**
 * Append an assistant message. Internal — called by the chat action
 * after the model responds. Records model + token counts so
 * aiRequests-style reporting is possible per-turn.
 */
export const appendAssistantMessage = internalMutation({
  args: {
    requestId: v.optional(v.string()),
    conversationId: v.id("conversations"),
    userId: v.id("users"),
    content: v.string(),
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
  },
  returns: v.id("chatMessages"),
  handler: async (
    ctx,
    { conversationId, userId, content, model, inputTokens, outputTokens, requestId },
  ) => {
    const conv = await ctx.db.get(conversationId);
    if (conv === null) throw new ConvexError("Conversation not found");
    if (conv.userId !== userId) throw new ConvexError("Not authorized");
    const id = await ctx.db.insert("chatMessages", {
      conversationId: conv._id,
      userId: conv.userId,
      role: "assistant",
      requestId,
      content,
      model,
      inputTokens,
      outputTokens,
    });
    await ctx.db.patch(conv._id, { updatedAt: Date.now() });
    return id;
  },
});

/**
 * Fetch recent history for the chat action. Ownership by userId (not
 * by ctx.auth, which behaves differently between actions and queries).
 */
export const listMessagesForAction = internalQuery({
  args: {
    conversationId: v.id("conversations"),
    userId: v.id("users"),
  },
  returns: v.array(
    v.object({
      role: v.union(v.literal("user"), v.literal("assistant")),
      content: v.string(),
    }),
  ),
  handler: async (ctx, { conversationId, userId }) => {
    const conv = await ctx.db.get(conversationId);
    if (conv === null) throw new ConvexError("Conversation not found");
    if (conv.userId !== userId) throw new ConvexError("Not authorized");
    // Last 20 turns (bounds prompt cost), returned oldest-first.
    const rows = await ctx.db
      .query("chatMessages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", conversationId),
      )
      .order("desc")
      .take(20);
    return rows.reverse().map((r) => ({ role: r.role, content: r.content }));
  },
});
