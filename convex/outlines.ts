import { assertNoEvidenceGaps, approvalFields, assertChapterReady, invalidateChapters } from "./defenceWorkflow";
import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server";
import {
  MAX_SECTIONS_PER_PROJECT,
  requireProjectAccess,
} from "./academicProjects";
import {
  requireWorkspaceRoleFor,
  resolveEffectiveWorkspaceRole,
} from "./workspaces";

/**
 * Outline management for academic projects. Each project has an
 * ordered list of `outlineSections`. Sections can nest one level
 * (parentId) so users can express chapter → section trees.
 *
 * `order` is a coarse sort key — we don't bother with fractional
 * indexing because reorders are relatively rare and the section
 * count per project is bounded (~50). Reorder rewrites all sibling
 * orders in one mutation.
 */

const sectionStatus = v.union(
  v.literal("outline"),
  v.literal("drafting"),
  v.literal("drafted"),
  v.literal("reviewed"),
);

const sectionShape = v.object({
  ...approvalFields,
  _id: v.id("outlineSections"),
  _creationTime: v.number(),
  projectId: v.id("academicProjects"),
  workspaceId: v.id("workspaces"),
  parentId: v.optional(v.id("outlineSections")),
  order: v.number(),
  title: v.string(),
  objective: v.optional(v.string()),
  targetWordCount: v.optional(v.number()),
  generatedText: v.optional(v.string()),
  status: sectionStatus,
  updatedAt: v.number(),
});

// ─── Queries ────────────────────────────────────────────────────────

export const list = query({
  args: { projectId: v.id("academicProjects") },
  returns: v.array(sectionShape),
  handler: async (ctx, { projectId }) => {
    // Silent auth: return [] for missing / unauthorized, matching
    // the read-side convention used by academicProjects.get.
    const project = await ctx.db.get(projectId);
    if (project === null) return [];
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      project.workspaceId,
      userId,
    );
    if (effective === null) return [];
    const rows = await ctx.db
      .query("outlineSections")
      .withIndex("by_project_and_order", (q) => q.eq("projectId", projectId))
      .take(MAX_SECTIONS_PER_PROJECT);
    return rows.map(reshape);
  },
});

export const get = query({
  args: { sectionId: v.id("outlineSections") },
  returns: v.union(v.null(), sectionShape),
  handler: async (ctx, { sectionId }) => {
    const section = await ctx.db.get(sectionId);
    if (section === null) return null;
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      section.workspaceId,
      userId,
    );
    if (effective === null) return null;
    return reshape(section);
  },
});

function reshape(section: Doc<"outlineSections">) {
  return {
    approvedBy: section.approvedBy,
    approvedAt: section.approvedAt,
    _id: section._id,
    _creationTime: section._creationTime,
    projectId: section.projectId,
    workspaceId: section.workspaceId,
    parentId: section.parentId,
    order: section.order,
    title: section.title,
    objective: section.objective,
    targetWordCount: section.targetWordCount,
    generatedText: section.generatedText,
    status: section.status,
    updatedAt: section.updatedAt,
  };
}

// ─── Mutations ──────────────────────────────────────────────────────

export const create = mutation({
  args: {
    projectId: v.id("academicProjects"),
    title: v.string(),
    parentId: v.optional(v.id("outlineSections")),
    objective: v.optional(v.string()),
    targetWordCount: v.optional(v.number()),
    order: v.optional(v.number()),
  },
  returns: v.id("outlineSections"),
  handler: async (ctx, args) => {
    const { project } = await requireProjectAccess(
      ctx,
      args.projectId,
      "editor",
    );
    if (project.defence) throw new ConvexError("Use the defence guide to manage this fixed chapter structure");
    if (args.parentId !== undefined) {
      const parent = await ctx.db.get(args.parentId);
      if (parent === null || parent.projectId !== args.projectId) {
        throw new ConvexError("Parent section belongs to a different project");
      }
    }
    const order = args.order ?? (await nextOrder(ctx, args.projectId));
    return await ctx.db.insert("outlineSections", {
      projectId: args.projectId,
      workspaceId: project.workspaceId,
      parentId: args.parentId,
      order,
      title: args.title.trim() || "Untitled section",
      objective: args.objective?.trim() || undefined,
      targetWordCount: args.targetWordCount,
      status: "outline",
      updatedAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: {
    expectedRevision: v.optional(v.number()),
    sectionId: v.id("outlineSections"),
    patch: v.object({
      title: v.optional(v.string()),
      objective: v.optional(v.union(v.string(), v.null())),
      targetWordCount: v.optional(v.union(v.number(), v.null())),
      generatedText: v.optional(v.union(v.string(), v.null())),
      status: v.optional(sectionStatus),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { sectionId, patch, expectedRevision }) => {
    const section = await ctx.db.get(sectionId);
    if (section === null) throw new ConvexError("Section not found");
    const { project } = await requireProjectAccess(ctx, section.projectId, "editor");
    if (project.defence) {
      if (project.defence.revision !== expectedRevision) throw new ConvexError("The book changed. Reload the latest chapter before saving");
      if (patch.status === "reviewed" || patch.title !== undefined) throw new ConvexError("Use the defence guide to change chapter titles or approve chapters");
      await assertChapterReady(ctx, project, section);
      if ((patch.generatedText?.length ?? 0) > 100000) throw new ConvexError("Chapter text is too long");
      await invalidateChapters(ctx, project, section.order);
    }
    const dbPatch: Record<string, unknown> = { updatedAt: Date.now() };
    for (const [key, raw] of Object.entries(patch)) {
      if (raw === undefined) continue;
      if (raw === null) {
        dbPatch[key] = undefined;
      } else if (typeof raw === "string" && key !== "generatedText") {
        const trimmed = raw.trim();
        dbPatch[key] = trimmed.length === 0 ? undefined : trimmed;
      } else {
        dbPatch[key] = raw;
      }
    }
    await ctx.db.patch(section._id, dbPatch);
    return null;
  },
});

export const remove = mutation({
  args: { sectionId: v.id("outlineSections") },
  returns: v.null(),
  handler: async (ctx, { sectionId }) => {
    const section = await ctx.db.get(sectionId);
    if (section === null) throw new ConvexError("Section not found");
    const { project } = await requireProjectAccess(ctx, section.projectId, "editor");
    if (project.defence) throw new ConvexError("Defence chapters cannot be removed");
    // Cascade: children of this section become orphans if we don't
    // handle them. Simplest: reparent children to this section's
    // parent (promoting them one level).
    const children = await ctx.db
      .query("outlineSections")
      .withIndex("by_parent_and_order", (q) => q.eq("parentId", section._id))
      .collect();
    for (const c of children) {
      await ctx.db.patch(c._id, {
        parentId: section.parentId,
        updatedAt: Date.now(),
      });
    }
    // Remove evidence pointing at this section.
    const evidence = await ctx.db
      .query("claimEvidence")
      .withIndex("by_section", (q) => q.eq("sectionId", section._id))
      .collect();
    for (const e of evidence) await ctx.db.delete(e._id);
    await ctx.db.delete(section._id);
    return null;
  },
});

/**
 * Reorder sections by rewriting the `order` field for every sibling.
 * Client sends the desired order of section ids at the current
 * parent level; we walk it and assign 0, 1, 2, …
 */
export const reorder = mutation({
  args: {
    projectId: v.id("academicProjects"),
    parentId: v.optional(v.id("outlineSections")),
    orderedIds: v.array(v.id("outlineSections")),
  },
  returns: v.null(),
  handler: async (ctx, { projectId, parentId, orderedIds }) => {
    const { project } = await requireProjectAccess(ctx, projectId, "editor");
    if (project.defence) throw new ConvexError("Defence chapters have a fixed order");
    // Fetch and verify each section belongs to this project + parent.
    for (let i = 0; i < orderedIds.length; i++) {
      const section = await ctx.db.get(orderedIds[i]);
      if (section === null) continue;
      if (section.projectId !== projectId) {
        throw new ConvexError("Section belongs to a different project");
      }
      if ((section.parentId ?? undefined) !== (parentId ?? undefined)) {
        throw new ConvexError("Section has a different parent than the reorder");
      }
      if (section.order !== i) {
        await ctx.db.patch(section._id, { order: i, updatedAt: Date.now() });
      }
    }
    return null;
  },
});

/**
 * Internal — called by the AI outline generator to replace an
 * entire outline in one shot. Existing sections are deleted (with
 * their evidence rows), and the new list is inserted in order.
 */
export const replaceAll = internalMutation({
  args: {
    projectId: v.id("academicProjects"),
    userId: v.id("users"),
    sections: v.array(
      v.object({
        title: v.string(),
        objective: v.optional(v.string()),
        targetWordCount: v.optional(v.number()),
      }),
    ),
  },
  returns: v.number(),
  handler: async (ctx, { projectId, userId, sections }) => {
    const project = await ctx.db.get(projectId);
    if (project === null) throw new ConvexError("Project not found");
    if (project.defence) throw new ConvexError("Use the defence guide instead of replacing its chapters");
    // Defense-in-depth: verify the invoking user still has editor
    // access even though the caller (AI action) already checked.
    await requireWorkspaceRoleFor(ctx, project.workspaceId, userId, "editor");
    // Wipe existing sections + their evidence.
    const existing = await ctx.db
      .query("outlineSections")
      .withIndex("by_project_and_order", (q) => q.eq("projectId", projectId))
      .take(MAX_SECTIONS_PER_PROJECT);
    for (const s of existing) {
      const evidence = await ctx.db
        .query("claimEvidence")
        .withIndex("by_section", (q) => q.eq("sectionId", s._id))
        .collect();
      for (const e of evidence) await ctx.db.delete(e._id);
      await ctx.db.delete(s._id);
    }
    const now = Date.now();
    for (let i = 0; i < sections.length; i++) {
      const s = sections[i];
      await ctx.db.insert("outlineSections", {
        projectId,
        workspaceId: project.workspaceId,
        order: i,
        title: s.title.trim() || `Section ${i + 1}`,
        objective: s.objective?.trim() || undefined,
        targetWordCount: s.targetWordCount,
        status: "outline",
        updatedAt: now,
      });
    }
    // Bump project status from draft → in-progress the first time
    // we get an outline.
    if (project.status === "draft") {
      await ctx.db.patch(projectId, {
        status: "in-progress",
        updatedAt: now,
      });
    }
    return sections.length;
  },
});

// ─── Helpers ────────────────────────────────────────────────────────

async function nextOrder(
  ctx: QueryCtx | MutationCtx,
  projectId: Id<"academicProjects">,
): Promise<number> {
  const last = await ctx.db
    .query("outlineSections")
    .withIndex("by_project_and_order", (q) => q.eq("projectId", projectId))
    .order("desc")
    .first();
  return last === null ? 0 : last.order + 1;
}


export const approveChapter = mutation({
  args: { sectionId: v.id("outlineSections"), expectedRevision: v.number(), confirmed: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { sectionId, expectedRevision, confirmed }) => {
    const section = await ctx.db.get(sectionId);
    if (!section) throw new ConvexError("Chapter not found");
    const { project, userId } = await requireProjectAccess(ctx, section.projectId, "editor");
    if (!project.defence || !confirmed) throw new ConvexError("Confirm that you reviewed this chapter");
    if (project.defence.revision !== expectedRevision) throw new ConvexError("The book changed. Review the latest draft before approving");
    await assertChapterReady(ctx, project, section);
    if (!section.generatedText?.trim()) throw new ConvexError("Write the chapter before approving it");
    assertNoEvidenceGaps(section.generatedText);
    await ctx.db.patch(sectionId, { approvedBy: userId, approvedAt: Date.now(), status: "reviewed" });
    await ctx.db.patch(project._id, { defence: { ...project.defence, revision: expectedRevision + 1 }, updatedAt: Date.now() });
    return null;
  },
});
