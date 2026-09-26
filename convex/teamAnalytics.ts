import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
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
 * Workspace admins only — rows include member emails.
 *
 * Notes on scope:
 *   - AI counters only include requests attributed to this
 *     workspace (see `aiRequestWorkspaceId`), never a member's usage
 *     in other workspaces.
 *   - Mentions are filtered to `workspaceId === args.workspaceId`
 *     so cross-workspace mention noise doesn't inflate the count.
 *
 * `now` is passed in from the client rather than read via
 * `Date.now()` — Convex query results are cached against their
 * arg set, and reading the wall clock inside a query would kill
 * cache reuse (and leave stale month keys after midnight rolls
 * over until a client re-subscribes).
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
  args: { workspaceId: v.id("workspaces"), now: v.number() },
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
  handler: async (ctx, { workspaceId, now }) => {
    // Admin-only: the rows carry member emails + per-member usage.
    await requireWorkspaceRole(ctx, workspaceId, "admin");

    const nowDate = new Date(now);
    const monthKey = `${nowDate.getUTCFullYear()}-${String(nowDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const monthStart = Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      1,
    );

    // Members roster.
    const members = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(200);

    // Documents authored this month, keyed by userId. Order desc so
    // a workspace with >2000 lifetime docs still returns the most
    // recent slice (which is where the current-month rows live).
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_workspace_and_updated", (q) =>
        q.eq("workspaceId", workspaceId),
      )
      .order("desc")
      .take(2000);
    const docsThisMonth = docs.filter((d) => d._creationTime >= monthStart);
    const docsByUser = countBy(docsThisMonth, (d) => String(d.userId));

    // Comments posted (thread creation only — counting every reply
    // separately would double-count long threads). Uses the
    // dedicated by_workspace_and_created index added in Phase 9.1
    // so we don't scan the deployment's entire comment corpus.
    const threads = await ctx.db
      .query("commentThreads")
      .withIndex("by_workspace_and_created", (q) =>
        q.eq("workspaceId", workspaceId).gte("createdAt", monthStart),
      )
      .take(2000);
    const commentsByUser = countBy(threads, (t) => String(t.createdBy));

    // Mentions received (both editor mentions and comment body
    // mentions land in `notifications` with kind === "mention").
    // Scoped to workspaceId so a mention in workspace B doesn't
    // count toward workspace A's rollup.
    const mentionCounts = new Map<string, number>();
    for (const member of members) {
      // Indexed range on the implicit `_creationTime` suffix — reads
      // only this month's rows instead of the oldest 500.
      const rows = await ctx.db
        .query("notifications")
        .withIndex("by_user_and_created", (q) =>
          q.eq("userId", member.userId).gte("_creationTime", monthStart),
        )
        .take(500);
      const inMonth = rows.filter(
        (r) => r.kind === "mention" && r.workspaceId === workspaceId,
      ).length;
      mentionCounts.set(String(member.userId), inMonth);
    }

    // AI usage per member — one indexed range scan per user, from the
    // later of month start / when they joined this workspace, counting
    // only requests attributed to THIS workspace (never a member's
    // activity elsewhere).
    const rows = await Promise.all(
      members.map(async (m) => {
        const user = await ctx.db.get(m.userId);
        const requests = await ctx.db
          .query("aiRequests")
          .withIndex("by_user", (q) =>
            q
              .eq("userId", m.userId)
              .gte("_creationTime", Math.max(monthStart, m._creationTime)),
          )
          .take(5000);
        const thisMonth = requests.filter(
          (r) => aiRequestWorkspaceId(r) === workspaceId,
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

/**
 * Workspace an AI request ran in. Undefined for chat, research and
 * pre-attribution rows, which are therefore never counted toward any
 * workspace (no leaking a member's usage from elsewhere).
 */
export function aiRequestWorkspaceId(
  r: Doc<"aiRequests">,
): Id<"workspaces"> | undefined {
  return r.workspaceId;
}

function countBy<T>(items: T[], key: (t: T) => string): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}
