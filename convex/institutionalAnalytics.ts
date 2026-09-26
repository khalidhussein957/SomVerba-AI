import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { requireOrgRole } from "./organizations";
import { aiRequestWorkspaceId } from "./teamAnalytics";

/**
 * Institution-wide analytics — Phase 9.3.3. Rolls up per-workspace
 * activity (docs / AI usage / comments / mentions) across every
 * workspace attached to an organization AND breaks it down by
 * assignment so faculty can see per-assignment progress.
 *
 * Faculty+ scope — students see only their own workspaces via
 * `teamAnalytics.forWorkspace` on their child workspace.
 *
 * Bounded reads (following the same caps as `teamAnalytics`):
 *   - 500 workspaces per org, 200 members per workspace, 200
 *     assignments per org. Anything past these caps warrants a
 *     materialized rollup.
 *
 * Client passes `now: v.number()` per Convex guidelines — queries
 * can't read the wall clock without killing cache reuse.
 */

const memberRowShape = v.object({
  userId: v.id("users"),
  name: v.union(v.string(), v.null()),
  email: v.union(v.string(), v.null()),
  docsAuthored: v.number(),
  aiRequests: v.number(),
  commentsPosted: v.number(),
  mentionsReceived: v.number(),
});

const assignmentRowShape = v.object({
  _id: v.id("assignments"),
  title: v.string(),
  ownerName: v.union(v.string(), v.null()),
  dueDate: v.optional(v.number()),
  studentCount: v.number(),
  submittedCount: v.number(),
  gradedCount: v.number(),
  overdue: v.boolean(),
});

export const forOrganization = query({
  args: { organizationId: v.id("organizations"), now: v.number() },
  returns: v.object({
    monthKey: v.string(),
    workspaceCount: v.number(),
    memberCount: v.number(),
    totals: v.object({
      docsAuthored: v.number(),
      aiRequests: v.number(),
      commentsPosted: v.number(),
      mentionsReceived: v.number(),
    }),
    perMember: v.array(memberRowShape),
    assignments: v.array(assignmentRowShape),
  }),
  handler: async (ctx, { organizationId, now }) => {
    // Faculty+ scope — students shouldn't see cross-workspace rollups.
    await requireOrgRole(ctx, organizationId, "faculty");

    const nowDate = new Date(now);
    const monthKey = `${nowDate.getUTCFullYear()}-${String(nowDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const monthStart = Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      1,
    );

    const workspaces = await ctx.db
      .query("workspaces")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    const workspaceIdSet = new Set(workspaces.map((w) => String(w._id)));

    // Aggregate per-user across every workspace in the org.
    const perUser = new Map<
      string,
      {
        userId: Id<"users">;
        docsAuthored: number;
        aiRequests: number;
        commentsPosted: number;
        mentionsReceived: number;
      }
    >();
    const touch = (
      userId: Id<"users">,
      patch: Partial<{
        docsAuthored: number;
        aiRequests: number;
        commentsPosted: number;
        mentionsReceived: number;
      }>,
    ) => {
      const key = String(userId);
      const cur =
        perUser.get(key) ??
        {
          userId,
          docsAuthored: 0,
          aiRequests: 0,
          commentsPosted: 0,
          mentionsReceived: 0,
        };
      cur.docsAuthored += patch.docsAuthored ?? 0;
      cur.aiRequests += patch.aiRequests ?? 0;
      cur.commentsPosted += patch.commentsPosted ?? 0;
      cur.mentionsReceived += patch.mentionsReceived ?? 0;
      perUser.set(key, cur);
    };

    // Documents authored this month.
    for (const w of workspaces) {
      const docs = await ctx.db
        .query("documents")
        .withIndex("by_workspace_and_updated", (q) =>
          q.eq("workspaceId", w._id),
        )
        .order("desc")
        .take(500);
      const thisMonth = docs.filter((d) => d._creationTime >= monthStart);
      for (const d of thisMonth) touch(d.userId, { docsAuthored: 1 });
    }

    // Comment threads authored this month.
    for (const w of workspaces) {
      const threads = await ctx.db
        .query("commentThreads")
        .withIndex("by_workspace_and_created", (q) =>
          q.eq("workspaceId", w._id).gte("createdAt", monthStart),
        )
        .take(500);
      for (const t of threads) touch(t.createdBy, { commentsPosted: 1 });
    }

    // Gather the full member set from workspaceMembers across the
    // org (union — the same user may be in multiple workspaces).
    // Also track when each member first joined (earliest membership
    // row) so usage from before they consented to joining is never
    // counted.
    const joinedAt = new Map<string, number>();
    const noteMember = (userId: Id<"users">, since: number) => {
      const key = String(userId);
      joinedAt.set(key, Math.min(joinedAt.get(key) ?? Infinity, since));
    };
    for (const w of workspaces) {
      const members = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", w._id))
        .take(200);
      for (const m of members) noteMember(m.userId, m._creationTime);
    }
    // Plus explicit org members (they may not have workspace rows
    // yet but still count toward the roster).
    const orgMembers = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    for (const m of orgMembers) noteMember(m.userId, m._creationTime);
    const memberIds = new Set(joinedAt.keys());

    // AI requests + mentions per member (scoped to org workspaces).
    // Use `_creationTime` ranges on the by_user indexes so we don't
    // read (and then throw away) months of historical rows every
    // render. Convex appends `_creationTime` to every index prefix,
    // so `.eq("userId").gte("_creationTime", monthStart)` is a
    // single indexed range scan.
    for (const idStr of memberIds) {
      const userId = idStr as Id<"users">;
      const aiRows = await ctx.db
        .query("aiRequests")
        .withIndex("by_user", (q) =>
          q
            .eq("userId", userId)
            .gte(
              "_creationTime",
              Math.max(monthStart, joinedAt.get(idStr) ?? monthStart),
            ),
        )
        .take(5000);
      // Only AI activity inside this org's workspaces — never a
      // member's platform-wide usage.
      const inOrg = aiRows.filter((r) => {
        const ws = aiRequestWorkspaceId(r);
        return ws !== undefined && workspaceIdSet.has(String(ws));
      }).length;
      if (inOrg > 0) touch(userId, { aiRequests: inOrg });
      const notifs = await ctx.db
        .query("notifications")
        .withIndex("by_user_and_created", (q) =>
          q.eq("userId", userId).gte("_creationTime", monthStart),
        )
        .take(500);
      const mentionsInMonth = notifs.filter(
        // Note: `workspaceId !== undefined` guard is load-bearing —
        // `String(undefined) === "undefined"` would spuriously match
        // if a mention notification lost its workspaceId.
        (r) =>
          r.kind === "mention" &&
          r.workspaceId !== undefined &&
          workspaceIdSet.has(String(r.workspaceId)),
      ).length;
      if (mentionsInMonth > 0)
        touch(userId, { mentionsReceived: mentionsInMonth });
    }

    // Assignments overview.
    const assignmentsRaw = await ctx.db
      .query("assignments")
      .withIndex("by_organization_and_created", (q) =>
        q.eq("organizationId", organizationId),
      )
      .order("desc")
      .take(200);
    const assignments = await Promise.all(
      assignmentsRaw.map(async (a) => {
        const owner = await ctx.db.get(a.ownerUserId);
        const links = await ctx.db
          .query("studentAssignments")
          .withIndex("by_assignment", (q) => q.eq("assignmentId", a._id))
          .take(500);
        return {
          _id: a._id,
          title: a.title,
          ownerName: owner?.name ?? owner?.email ?? null,
          dueDate: a.dueDate,
          studentCount: links.length,
          submittedCount: links.filter(
            (l) => l.status === "submitted" || l.status === "graded",
          ).length,
          gradedCount: links.filter((l) => l.status === "graded").length,
          overdue: a.dueDate !== undefined && a.dueDate < now,
        };
      }),
    );

    // Hydrate the per-member roster with names + emails.
    const perMember = await Promise.all(
      Array.from(perUser.values()).map(async (row) => {
        const user = await ctx.db.get(row.userId);
        return {
          userId: row.userId,
          name: user?.name ?? null,
          email: user?.email ?? null,
          docsAuthored: row.docsAuthored,
          aiRequests: row.aiRequests,
          commentsPosted: row.commentsPosted,
          mentionsReceived: row.mentionsReceived,
        };
      }),
    );

    const totals = {
      docsAuthored: perMember.reduce((s, r) => s + r.docsAuthored, 0),
      aiRequests: perMember.reduce((s, r) => s + r.aiRequests, 0),
      commentsPosted: perMember.reduce((s, r) => s + r.commentsPosted, 0),
      mentionsReceived: perMember.reduce(
        (s, r) => s + r.mentionsReceived,
        0,
      ),
    };
    return {
      monthKey,
      workspaceCount: workspaces.length,
      memberCount: memberIds.size,
      totals,
      perMember,
      assignments,
    };
  },
});
