import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireDocumentQuota } from "./billing/resourceQuota";
import { deleteAllVersions, maybeAutoSnapshot } from "./versions";
import {
  ensurePersonalWorkspace,
  requireWorkspaceRole,
  requireWorkspaceRoleFor,
  resolveEffectiveWorkspaceRole,
  type Role,
} from "./workspaces";
import { requireProjectAccess } from "./academicProjects";
import { deleteClaimsForDocument } from "./claims";

/**
 * Documents live inside a workspace and are gated by the caller's
 * membership role there:
 *   viewer  → read documents + versions
 *   editor  → viewer + create/update/delete
 *   admin   → editor + workspace management (handled in workspaces.ts)
 *
 * The `userId` column on documents is retained as a creator field for
 * audit + display ("created by …") but authorization goes through the
 * workspace, not that column.
 *
 * Legacy documents (created pre-Phase 3, before workspaces existed)
 * still have `workspaceId === undefined` until the owner's next hit,
 * at which point `ensurePersonalWorkspace` backfills them into their
 * personal workspace. Reads treat missing workspaceId as "owner-only"
 * so the migration is invisible.
 */

const EMPTY_DOC = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph" }],
});

async function requireUser(ctx: QueryCtx | MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Not authenticated");
  return userId;
}

/**
 * Load a document and authorize the caller at (at least) `minimum`
 * role in its workspace. Legacy docs without a workspaceId only allow
 * their creator (which matches the pre-Phase-3 ownership model exactly).
 */
export async function loadDocumentWithRole(
  ctx: QueryCtx | MutationCtx,
  docId: Id<"documents">,
  minimum: Role,
): Promise<Doc<"documents">> {
  const doc = await ctx.db.get(docId);
  if (doc === null) throw new ConvexError("Document not found");
  const userId = await requireUser(ctx);
  if (doc.workspaceId === undefined) {
    // Legacy pre-Phase-3 row: fall back to direct-owner check.
    if (doc.userId !== userId) throw new ConvexError("Not authorized");
    return doc;
  }
  await requireWorkspaceRoleFor(ctx, doc.workspaceId, userId, minimum);
  return doc;
}

const summaryShape = v.object({
  _id: v.id("documents"),
  _creationTime: v.number(),
  title: v.string(),
  updatedAt: v.number(),
  workspaceId: v.optional(v.id("workspaces")),
});

const fullShape = v.object({
  _id: v.id("documents"),
  _creationTime: v.number(),
  title: v.string(),
  contentJson: v.string(),
  updatedAt: v.number(),
  workspaceId: v.optional(v.id("workspaces")),
  role: v.union(v.literal("viewer"), v.literal("editor"), v.literal("admin")),
});

/**
 * List the caller's own documents (across every workspace they belong
 * to). Query-only: does not provision a personal workspace since queries
 * can't write. If the user has no workspace yet, we return their legacy
 * user-owned docs so the dashboard stays functional on first load.
 */
export const list = query({
  args: {},
  returns: v.array(summaryShape),
  handler: async (ctx) => {
    // Silent auth: return [] for unauthenticated callers so the
    // dashboard doesn't throw during the sign-out transition (the
    // Convex client keeps subscribing until it unmounts, and the
    // auth cookie clears first). Matches the pattern used by
    // outlines.list.
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    // Collect docs from every workspace the caller belongs to, plus any
    // still-unmigrated legacy docs owned directly. Cap total at 200 so
    // a runaway account can't blow up the response.
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(50);
    const byId = new Map<Id<"documents">, Doc<"documents">>();
    for (const m of memberships) {
      const docs = await ctx.db
        .query("documents")
        .withIndex("by_workspace_and_updated", (q) =>
          q.eq("workspaceId", m.workspaceId),
        )
        .order("desc")
        .take(100);
      for (const d of docs) byId.set(d._id, d);
    }
    // Legacy docs (not yet backfilled) still live under by_user.
    const legacy = await ctx.db
      .query("documents")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
      .filter((q) => q.eq(q.field("workspaceId"), undefined))
      .order("desc")
      .take(100);
    for (const d of legacy) byId.set(d._id, d);
    return [...byId.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 200)
      .map(toSummary);
  },
});

const toSummary = (r: Doc<"documents">) => ({
  _id: r._id,
  _creationTime: r._creationTime,
  title: r.title,
  updatedAt: r.updatedAt,
  workspaceId: r.workspaceId,
});

/**
 * One workspace's documents, newest edit first, a page at a time. The
 * documents page uses this so a large workspace isn't cut off at
 * `list`'s cap. Silent for signed-out callers, like `list`.
 */
export const listForWorkspace = query({
  args: {
    workspaceId: v.id("workspaces"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(summaryShape),
  handler: async (ctx, { workspaceId, paginationOpts }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return { page: [], isDone: true, continueCursor: "" };
    await requireWorkspaceRoleFor(ctx, workspaceId, userId, "viewer");
    const result = await ctx.db
      .query("documents")
      .withIndex("by_workspace_and_updated", (q) =>
        q.eq("workspaceId", workspaceId),
      )
      .order("desc")
      .paginate(paginationOpts);
    return { ...result, page: result.page.map(toSummary) };
  },
});

export const get = query({
  args: { id: v.id("documents") },
  returns: v.union(v.null(), fullShape),
  handler: async (ctx, { id }) => {
    // Return null (not throw) when unauthenticated so the editor page can
    // redirect gracefully without a 500.
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const doc = await ctx.db.get(id);
    if (doc === null) return null;
    // Legacy docs without a workspaceId only return to their creator.
    if (doc.workspaceId === undefined) {
      if (doc.userId !== userId) return null;
      return {
        _id: doc._id,
        _creationTime: doc._creationTime,
        title: doc.title,
        contentJson: doc.contentJson,
        updatedAt: doc.updatedAt,
        workspaceId: doc.workspaceId,
        // Legacy behaviour: sole owner is effectively admin of the doc.
        role: "admin" as const,
      };
    }
    // Phase 9.3.2: `resolveEffectiveWorkspaceRole` composes direct
    // workspaceMembers with org-role fallback so faculty +
    // supervisors + orgAdmins get read access to student workspaces
    // attached to their org without a per-workspace membership row.
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      doc.workspaceId,
      userId,
    );
    if (effective === null) return null;
    return {
      _id: doc._id,
      _creationTime: doc._creationTime,
      title: doc.title,
      contentJson: doc.contentJson,
      updatedAt: doc.updatedAt,
      workspaceId: doc.workspaceId,
      role: effective.role,
    };
  },
});

export const create = mutation({
  args: {
    title: v.optional(v.string()),
    // Explicit workspace target for future multi-workspace UI. When
    // omitted, we drop the doc into the caller's personal workspace,
    // creating it (and backfilling any legacy docs) on the way in.
    workspaceId: v.optional(v.id("workspaces")),
    // Create the document inside an academic project (and its workspace).
    projectId: v.optional(v.id("academicProjects")),
  },
  returns: v.id("documents"),
  handler: async (ctx, { title, workspaceId: requested, projectId }) => {
    const userId = await requireUser(ctx);
    let workspaceId: Id<"workspaces">;
    if (projectId !== undefined) {
      const { project } = await requireProjectAccess(ctx, projectId, "editor");
      workspaceId = project.workspaceId;
    } else if (requested !== undefined) {
      // Must be an editor+ in the target workspace to create documents.
      await requireWorkspaceRole(ctx, requested, "editor");
      workspaceId = requested;
    } else {
      const personal = await ensurePersonalWorkspace(ctx, userId);
      workspaceId = personal._id;
    }
    // Plan-scoped document cap.
    await requireDocumentQuota(ctx, userId);
    const now = Date.now();
    return await ctx.db.insert("documents", {
      userId,
      workspaceId,
      title: title?.trim() || "Untitled",
      contentJson: EMPTY_DOC,
      updatedAt: now,
      projectId,
    });
  },
});

export const updateContent = mutation({
  args: {
    id: v.id("documents"),
    title: v.optional(v.string()),
    contentJson: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { id, title, contentJson }) => {
    const doc = await loadDocumentWithRole(ctx, id, "editor");
    // Take an autosnapshot BEFORE patching so the version captures the
    // "old" state (i.e. restoring the version rolls back to what the
    // doc looked like before this edit). Throttled inside the helper.
    // Wrapped in try/catch so a snapshot failure (e.g. transient
    // storage error) never blocks the user's edit from persisting —
    // the edit itself is the priority; version history is best-effort.
    if (contentJson !== undefined) {
      try {
        await maybeAutoSnapshot(ctx, doc, contentJson);
      } catch (err) {
        console.error("Autosnapshot failed (edit will still save):", err);
      }
    }
    const patch: Partial<Doc<"documents">> = { updatedAt: Date.now() };
    if (title !== undefined) patch.title = title.trim() || "Untitled";
    if (contentJson !== undefined) patch.contentJson = contentJson;
    await ctx.db.patch(doc._id, patch);
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    // Only editors and admins can delete. Viewers get a "Not authorized"
    // instead of silently succeeding on a doc they can't manage.
    const doc = await loadDocumentWithRole(ctx, id, "editor");
    // Clean up dependent version rows first so we don't orphan them.
    await deleteAllVersions(ctx, doc._id);
    await deleteClaimsForDocument(ctx, doc._id);
    await ctx.runMutation(components.prosemirrorSync.lib.deleteDocument, {
      id: doc._id,
    });
    await ctx.db.delete(doc._id);
    return null;
  },
});
