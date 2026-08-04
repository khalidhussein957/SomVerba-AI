import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { requireWorkspaceRole } from "./workspaces";

/**
 * Per-workspace member activity dashboard. Aggregates existing
 * tables (documents / aiRequests / commentThreads / notifications)
 * into one row per member for the current calendar month.
 *
 * Read-heavy — one workspace with 50 members + 500 docs +
 * 2000 AI calls in a month reads ~O(2500) rows. Cap at 200
 * members per workspace and 5000 aiRequests per user in the
 * window; anything larger warrants a materialized rollup table.
 *
 * Any workspace member (viewer+) can read — the numbers are
 * team-facing, not per-user private telemetry.
 */

const memberRowShape = v.object({
  userId: v.id("users"),
  name: v.union(v.string(), v.null()),
  email: v.union(v.string(), v.null()),
  role: v.union(v.literal("viewer"), v.literal("editor"), v.literal("admin")),
  docsAuthored: v.number(),
  aiRequests: v.number(),
  aiRequestsSmall: v.number(),
  aiRequestsLarge: v.number(),
  commentsPosted: v.number(),
  mentionsReceived: v.number(),
});

export const forWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    monthKey: v.string(),
    rows: v.array(memberRowShape),
    totals: v.object({
      docsAuthored: v.number(),
      aiRequests: v.number(),
      commentsPosted: v.number(),
      mentionsReceived: v.number(),
    }),
  }),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "viewer");

    const now = new Date();
    const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);

    // Members roster.
    const members = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(200);

    // Documents authored this month, keyed by userId.
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_workspace_and_updated", (q) =>
        q.eq("workspaceId", workspaceId),
      )
      .take(2000);
    const docsThisMonth = docs.filter((d) => d._creationTime >= monthStart);
    const docsByUser = countBy(docsThisMonth, (d) => String(d.userId));

    // Comments posted (thread creation only — counting every reply
    // separately would double-count long threads).
    const threads = await ctx.db
      .query("commentThreads")
      .withIndex("by_document") // no by_workspace index today; scan by doc
      .filter((q) => q.eq(q.field("workspaceId"), workspaceId))
      .take(2000);
    const threadsThisMonth = threads.filter(
      (t) => t.createdAt >= monthStart,
    );
    const commentsByUser = countBy(threadsThisMonth, (t) =>
      String(t.createdBy),
    );

    // Mentions received (both editor mentions and comment body
    // mentions land in `notifications` with kind === "mention").
    const mentionCounts = new Map<string, number>();
    for (const member of members) {
      const rows = await ctx.db
        .query("notifications")
        .withIndex("by_user_and_created", (q) =>
          q.eq("userId", member.userId),
        )
        .take(500);
      const inMonth = rows.filter(
        (r) => r._creationTime >= monthStart && r.kind === "mention",
      ).length;
      mentionCounts.set(String(member.userId), inMonth);
    }

    // AI usage per member — one indexed scan per user (bounded).
    const rows = await Promise.all(
      members.map(async (m) => {
        const user = await ctx.db.get(m.userId);
        const requests = await ctx.db
          .query("aiRequests")
          .withIndex("by_user", (q) => q.eq("userId", m.userId))
          .take(5000);
        const thisMonth = requests.filter(
          (r) => r._creationTime >= monthStart,
        );
        const small = thisMonth.filter((r) => r.tier === "small").length;
        const large = thisMonth.filter((r) => r.tier === "large").length;
        return {
          userId: m.userId,
          name: user?.name ?? null,
          email: user?.email ?? null,
          role: m.role,
          docsAuthored: docsByUser.get(String(m.userId)) ?? 0,
          aiRequests: thisMonth.length,
          aiRequestsSmall: small,
          aiRequestsLarge: large,
          commentsPosted: commentsByUser.get(String(m.userId)) ?? 0,
          mentionsReceived: mentionCounts.get(String(m.userId)) ?? 0,
        };
      }),
    );

    const totals = {
      docsAuthored: rows.reduce((s, r) => s + r.docsAuthored, 0),
      aiRequests: rows.reduce((s, r) => s + r.aiRequests, 0),
      commentsPosted: rows.reduce((s, r) => s + r.commentsPosted, 0),
      mentionsReceived: rows.reduce((s, r) => s + r.mentionsReceived, 0),
    };
    return { monthKey, rows, totals };
  },
});

function countBy<T>(items: T[], key: (t: T) => string): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

// Keeps unused-import lint quiet if a consumer imports these types.
void ({} as Doc<"users"> | Id<"workspaces"> | QueryCtx);
