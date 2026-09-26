import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { loadDocumentWithRole } from "./documents";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { getMembership } from "./workspaces";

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

/**
 * Wire shape returned to the client. `readAt` normalises to null
 * for the client's convenience, but storage keeps `readAt` as
 * `v.optional(v.number())` — a row is unread iff the field is
 * ABSENT. The `by_user_unread` index queries on `readAt === undefined`
 * so we must NEVER write `null` back into storage (only `undefined`
 * via ctx.db.patch), otherwise the index would silently mis-count.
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
    // Cap at 99 exactly — the badge renders "99+" for anything
    // above 99, and a `take(100)` used to hand back "100" for that
    // edge case which overflowed the tiny badge (three chars in a
    // 4×4 slot). Anything at the cap already means "99+" visually.
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user_unread", (q) =>
        q.eq("userId", userId).eq("readAt", undefined),
      )
      .take(99);
    return rows.length;
  },
});

/**
 * Single-query surface that combines the header dropdown's two
 * reads (`list` + `unreadCount`) so the client subscribes once and
 * every notification insert only triggers one live-query
 * invalidation instead of two.
 */
export const listWithUnread = query({
  args: {},
  returns: v.object({
    items: v.array(notificationShape),
    unreadCount: v.number(),
  }),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return { items: [], unreadCount: 0 };
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user_and_created", (q) => q.eq("userId", userId))
      .order("desc")
      .take(40);
    const items = await Promise.all(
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
    // Count unread across the full unread set (not just those in
    // the last 40) so the badge is accurate even when there are
    // more unreads than the dropdown shows.
    const unreadRows = await ctx.db
      .query("notifications")
      .withIndex("by_user_unread", (q) =>
        q.eq("userId", userId).eq("readAt", undefined),
      )
      .take(99);
    return { items, unreadCount: unreadRows.length };
  },
});

export const markRead = mutation({
  args: { ids: v.array(v.id("notifications")) },
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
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

/**
 * Cursor-based inbox query for `/dashboard/inbox`. Returns rows
 * chronologically (newest first) with optional filters by kind +
 * read state, plus a `nextCursor` for "Load more" pagination.
 *
 * We paginate by `_creationTime` (via the `by_user_and_created`
 * index) rather than a Convex `paginate()` helper because the
 * filters may exclude arbitrary rows — a fixed page size after
 * filtering could return anywhere from 0 to N items per page.
 */
export const listPaged = query({
  args: {
    kind: v.union(
      v.literal("all"),
      v.literal("mention"),
      v.literal("comment"),
      v.literal("comment_reply"),
      v.literal("assignment"),
    ),
    readState: v.union(
      v.literal("all"),
      v.literal("unread"),
      v.literal("read"),
    ),
    cursor: v.optional(v.number()),
  },
  returns: v.object({
    items: v.array(notificationShape),
    nextCursor: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, { kind, readState, cursor }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return { items: [], nextCursor: null };
    // Fetch a slightly larger window than we return so filtered-out
    // rows don't collapse the effective page size. Capped at 200
    // per call to bound the read cost.
    const WINDOW = 100;
    const PAGE = 25;
    // Base query narrows to this user via the index; only add the
    // `q.lt` filter when we actually have a cursor. The prior
    // no-op eq-userId branch was redundant with `withIndex`.
    const baseQuery = ctx.db
      .query("notifications")
      .withIndex("by_user_and_created", (q) => q.eq("userId", userId))
      .order("desc");
    const fetched = await (cursor === undefined
      ? baseQuery
      : baseQuery.filter((q) =>
          q.lt(q.field("_creationTime"), cursor),
        )
    ).take(WINDOW);
    const filtered = fetched.filter((n) => {
      if (kind !== "all" && n.kind !== kind) return false;
      if (readState === "unread" && n.readAt !== undefined) return false;
      if (readState === "read" && n.readAt === undefined) return false;
      return true;
    });
    const page = filtered.slice(0, PAGE);
    // Next cursor must come from the LAST EMITTED row, not the
    // last fetched — otherwise `filtered[PAGE..WINDOW]` (rows
    // that matched the filter but didn't fit this page) would be
    // stranded. If we still have unemitted matches in the window,
    // continue right after the last emitted row; only fall back to
    // the fetched window's edge when everything matched.
    const lastEmitted = page[page.length - 1];
    let nextCursor: number | null = null;
    if (page.length === 0) {
      // Whole window filtered out — jump the cursor to just after
      // the last fetched row so subsequent calls make forward
      // progress.
      nextCursor =
        fetched.length < WINDOW
          ? null
          : (fetched[fetched.length - 1]?._creationTime ?? null);
    } else if (filtered.length > PAGE) {
      // More matches in this window — continue from the last
      // emitted row so nothing gets lost.
      nextCursor = lastEmitted!._creationTime;
    } else if (fetched.length < WINDOW) {
      // Reached end of the user's stream.
      nextCursor = null;
    } else {
      // Emitted everything that matched in this window; continue
      // past the fetched edge to keep scanning.
      nextCursor = fetched[fetched.length - 1]?._creationTime ?? null;
    }
    const items = await Promise.all(
      page.map(async (n) => {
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
    return { items, nextCursor };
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
 * Public mutation the editor pings when it notices new `mention`
 * nodes anchored in the doc. It's a NOTIFICATION HINT, not a
 * client-authoritative fan-out — this function:
 *
 *   1. Verifies the caller has viewer access to the document.
 *   2. Loads the document's contentJson and walks it server-side
 *      to enumerate `mention` nodes (client-supplied `userIds` is
 *      ignored — trusting it would let any signed-in user spam
 *      arbitrary users with attacker-controlled preview text).
 *   3. Intersects against workspace membership so a stray mention
 *      pointing at a non-member userId (imported doc, deleted user)
 *      can't trigger a stray notification.
 *   4. De-dupes against the target's unread mention notifications
 *      for the same document + actor via the `by_user_unread` index.
 */
export const notifyMentions = mutation({
  args: {
    documentId: v.id("documents"),
  },
  returns: v.number(),
  handler: async (ctx, { documentId }) => {
    const actorId = await getAuthUserId(ctx);
    if (actorId === null) return 0;
    // Auth gate: viewer access is enough — read-only users may
    // still notice a mention was inserted by an editor and this
    // shouldn't be gated harder than the editor itself.
    const doc = await loadDocumentWithRole(ctx, documentId, "viewer");
    // Walk the persisted contentJson server-side so a malicious
    // client can't influence which users get notified. Parse
    // failures fall through as zero mentions.
    let mentionedIds: Id<"users">[] = [];
    try {
      const json = JSON.parse(doc.contentJson) as unknown;
      mentionedIds = collectMentionUserIds(json) as Id<"users">[];
    } catch {
      return 0;
    }
    if (mentionedIds.length === 0) return 0;
    // De-dupe + drop self-mentions.
    const uniqueTargets = Array.from(
      new Set(
        mentionedIds
          .map(String)
          .filter((u) => u !== String(actorId)),
      ),
    ) as Id<"users">[];
    if (uniqueTargets.length === 0) return 0;
    // Intersect against workspace membership so an orphaned
    // mention (member removed / doc imported from elsewhere)
    // can't fire a notification. Legacy user-owned docs have no
    // workspace — accept mentions there too since only the owner
    // can be a target.
    let validTargets: Id<"users">[];
    if (doc.workspaceId === undefined) {
      validTargets = uniqueTargets.filter((u) => u === doc.userId);
    } else {
      const workspaceId = doc.workspaceId;
      const memberships = await Promise.all(
        uniqueTargets.map((u) => getMembership(ctx, workspaceId, u)),
      );
      validTargets = uniqueTargets.filter((_, i) => memberships[i] !== null);
    }
    if (validTargets.length === 0) return 0;

    let inserted = 0;
    const actor = await ctx.db.get(actorId);
    const actorLabel = actor?.name ?? actor?.email ?? "Someone";
    for (const target of validTargets) {
      // Unread dedup: one notification per (target, document,
      // actor) at a time. Once the user marks it read a fresh
      // mention re-notifies. Query narrows by target via the
      // index so we never scan another user's rows.
      const priorUnread = await ctx.db
        .query("notifications")
        .withIndex("by_user_unread", (q) =>
          q.eq("userId", target).eq("readAt", undefined),
        )
        .take(200);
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
 * Walk a ProseMirror JSON tree and collect every `mention` node's
 * `attrs.userId`. Server-side substitute for the client-side
 * `currentMentionIds` set so an attacker can't smuggle in
 * arbitrary target ids via the mutation args.
 */
function collectMentionUserIds(json: unknown): string[] {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    const n = node as {
      type?: string;
      attrs?: { userId?: unknown };
      content?: unknown[];
    };
    if (n.type === "mention" && typeof n.attrs?.userId === "string") {
      out.push(n.attrs.userId);
    }
    if (Array.isArray(n.content)) {
      for (const child of n.content) walk(child);
    }
  };
  walk(json);
  return out;
}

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
  // Hard cap on writes per mutation. Convex has a soft ~4k
  // per-transaction write ceiling and enforces bandwidth limits
  // well before that; capping the fan-out at 50 keeps any single
  // comment / assignment safely inside those limits. Callers
  // already narrow targetIds to interested parties (thread
  // participants + assignee), so hitting the cap should be rare —
  // if it becomes common we push fan-out onto ctx.scheduler.
  if (uniqueTargets.length > 50) {
    console.warn(
      `notifyForComment: truncating fan-out from ${uniqueTargets.length} to 50 (doc=${documentId})`,
    );
  }
  const bounded = uniqueTargets.slice(0, 50);
  for (const target of bounded) {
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
 * Sibling of `notifyForComment` for `@mention` tokens inside a
 * comment body. Uses `kind: "mention"` so the Inbox "Mentions"
 * filter surfaces these rows (using "comment" would silently hide
 * them). Dedupes per (target, threadRowId, actor) so replying
 * multiple times mentioning the same user doesn't stack unread
 * rows.
 */
export async function notifyForCommentMention(
  ctx: MutationCtx,
  {
    actorId,
    documentId,
    workspaceId,
    threadRowId,
    targetIds,
    preview,
  }: {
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
  if (uniqueTargets.length > 50) {
    console.warn(
      `notifyForCommentMention: truncating fan-out from ${uniqueTargets.length} to 50 (doc=${documentId})`,
    );
  }
  const bounded = uniqueTargets.slice(0, 50);
  for (const target of bounded) {
    // Dedup: one unread mention notification per (target,
    // threadRowId, actor). Once the user marks it read, a fresh
    // mention re-notifies.
    const priorUnread = await ctx.db
      .query("notifications")
      .withIndex("by_user_unread", (q) =>
        q.eq("userId", target).eq("readAt", undefined),
      )
      .take(200);
    const dup = priorUnread.find(
      (n) =>
        n.kind === "mention" &&
        n.threadRowId === threadRowId &&
        n.actorId === actorId,
    );
    if (dup) continue;
    await ctx.db.insert("notifications", {
      userId: target,
      kind: "mention",
      actorId,
      documentId,
      workspaceId,
      threadRowId,
      preview,
    });
  }
}

/**
 * Internal cleanup — remove notifications older than 90 days.
 * Scheduled daily from `crons.ts`. Walks the built-in
 * `by_creation_time` index 500 rows at a time and reschedules itself
 * until the backlog is gone, so each txn stays small.
 */
export const purgeOld = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const stale = await ctx.db
      .query("notifications")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
      .take(500);
    for (const row of stale) await ctx.db.delete(row._id);
    if (stale.length === 500) {
      await ctx.scheduler.runAfter(0, internal.notifications.purgeOld, {});
    }
    return stale.length;
  },
});
