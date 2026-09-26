import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireProjectAccess } from "./academicProjects";
import { requireWorkspaceRole } from "./workspaces";

/**
 * Read + delete surface for claim ↔ source evidence rows. The AI
 * extractor in `ai/projectActions.extractEvidence` writes new rows;
 * users can review and remove them from the client.
 */

const evidenceShape = v.object({
  _id: v.id("claimEvidence"),
  _creationTime: v.number(),
  projectId: v.optional(v.id("academicProjects")),
  sectionId: v.optional(v.id("outlineSections")),
  sourceId: v.id("researchSources"),
  claim: v.string(),
  role: v.union(
    v.literal("supporting"),
    v.literal("conflicting"),
    v.literal("gap"),
    v.literal("context"),
  ),
  quote: v.optional(v.string()),
  notes: v.optional(v.string()),
  aiConfidence: v.optional(v.number()),
});

export const listForProject = query({
  args: { projectId: v.id("academicProjects") },
  returns: v.array(evidenceShape),
  handler: async (ctx, { projectId }) => {
    await requireProjectAccess(ctx, projectId, "viewer");
    const rows = await ctx.db
      .query("claimEvidence")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(500);
    return rows.map((r) => ({
      _id: r._id,
      _creationTime: r._creationTime,
      projectId: r.projectId,
      sectionId: r.sectionId,
      sourceId: r.sourceId,
      claim: r.claim,
      role: r.role,
      quote: r.quote,
      notes: r.notes,
      aiConfidence: r.aiConfidence,
    }));
  },
});

export const remove = mutation({
  args: { evidenceId: v.id("claimEvidence") },
  returns: v.null(),
  handler: async (ctx, { evidenceId }) => {
    const row = await ctx.db.get(evidenceId);
    if (row === null) throw new ConvexError("Evidence not found");
    // Project evidence follows project access; a document claim's
    // evidence follows its workspace.
    if (row.projectId) {
      await requireProjectAccess(ctx, row.projectId, "editor");
    } else {
      await requireWorkspaceRole(ctx, row.workspaceId, "editor");
    }
    await ctx.db.delete(evidenceId);
    return null;
  },
});
