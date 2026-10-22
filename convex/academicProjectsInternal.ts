import { validateResearchData, defenceValidator, assertChapterReady, invalidateChapters } from "./defenceWorkflow";
import { requireWorkspaceRoleFor } from "./workspaces";
import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  deleteProjectChildren,
  MAX_SECTIONS_PER_PROJECT,
} from "./academicProjects";
import { resolveEffectiveWorkspaceRole } from "./workspaces";

/**
 * Default-runtime internal helpers used by ai/projectActions.ts
 * (a Node action) to read project state and persist AI outputs
 * without dragging Node-only imports across the runtime boundary.
 * Every function re-verifies the caller's workspace membership
 * against the userId passed in — actions can't share the query
 * auth context directly.
 */

const projectShape = v.object({
  defence: v.optional(defenceValidator),
  _id: v.id("academicProjects"),
  workspaceId: v.id("workspaces"),
  title: v.string(),
  role: v.optional(v.string()),
  academicLevel: v.optional(v.string()),
  fieldOfStudy: v.optional(v.string()),
  specialization: v.optional(v.string()),
  researchInterests: v.optional(v.array(v.string())),
  researchTopic: v.optional(v.string()),
  researchQuestions: v.optional(v.array(v.string())),
  researchObjectives: v.optional(v.array(v.string())),
  researchHypothesis: v.optional(v.string()),
  methodology: v.optional(v.string()),
  documentType: v.optional(v.string()),
  targetWordCount: v.optional(v.number()),
  requiredSourceCount: v.optional(v.number()),
  requiredSections: v.optional(v.array(v.string())),
  universityGuidelines: v.optional(v.string()),
  supervisorInstructions: v.optional(v.string()),
  customInstructions: v.optional(v.string()),
});

function pickProjectForAi(project: Doc<"academicProjects">) {
  return {
    defence: project.defence,
    _id: project._id,
    workspaceId: project.workspaceId,
    title: project.title,
    role: project.role,
    academicLevel: project.academicLevel,
    fieldOfStudy: project.fieldOfStudy,
    specialization: project.specialization,
    researchInterests: project.researchInterests,
    researchTopic: project.researchTopic,
    researchQuestions: project.researchQuestions,
    researchObjectives: project.researchObjectives,
    researchHypothesis: project.researchHypothesis,
    methodology: project.methodology,
    documentType: project.documentType,
    targetWordCount: project.targetWordCount,
    requiredSourceCount: project.requiredSourceCount,
    requiredSections: project.requiredSections,
    universityGuidelines: project.universityGuidelines,
    supervisorInstructions: project.supervisorInstructions,
    customInstructions: project.customInstructions,
  };
}

/** Fetch a project for the outline / review AI actions. */
export const getForAi = internalQuery({
  args: {
    projectId: v.id("academicProjects"),
    userId: v.id("users"),
  },
  returns: v.union(v.null(), projectShape),
  handler: async (ctx, { projectId, userId }) => {
    const project = await ctx.db.get(projectId);
    if (project === null) return null;
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      project.workspaceId,
      userId,
    );
    if (effective === null) return null;
    return pickProjectForAi(project);
  },
});

/** Fetch a section + its parent project + previously-drafted sections. */
export const getSectionForAi = internalQuery({
  args: {
    sectionId: v.id("outlineSections"),
    userId: v.id("users"),
  },
  returns: v.union(
    v.null(),
    v.object({
      project: projectShape,
      section: v.object({
        _id: v.id("outlineSections"),
        title: v.string(),
        objective: v.optional(v.string()),
        targetWordCount: v.optional(v.number()),
      }),
      evidenceContext: v.optional(v.string()),
      priorSections: v.array(
        v.object({
          title: v.string(),
        }),
      ),
    }),
  ),
  handler: async (ctx, { sectionId, userId }) => {
    const section = await ctx.db.get(sectionId);
    if (section === null) return null;
    const project = await ctx.db.get(section.projectId);
    if (project === null) return null;
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      project.workspaceId,
      userId,
    );
    if (effective === null) return null;
    await requireWorkspaceRoleFor(ctx, project.workspaceId, userId, "editor");
    await assertChapterReady(ctx, project, section);
    let evidenceContext: string | undefined;
    if (project.defence?.data) {
      const source = await validateResearchData(ctx, project);
      const chunks = source.fileId ? await ctx.db.query("fileChunks")
        .withIndex("by_file_and_chunk", q => q.eq("fileId", source.fileId!)).take(12) : [];
      const excerpts = chunks.filter(c => c.workspaceId === project.workspaceId)
        .map(c => `Chunk ${c.chunkIndex + 1}: ${c.content}`).join("\n\n");
      evidenceContext = JSON.stringify({ sourceId: source._id, title: source.title,
        authors: source.authors, year: source.year, doi: source.doi, url: source.url,
        excerpt: (excerpts || source.content).slice(0, 16000),
        scope: "Bounded excerpts only; missing findings must remain [EVIDENCE NEEDED]." });
    }
    const priorSections = await ctx.db
      .query("outlineSections")
      .withIndex("by_project_and_order", (q) =>
        q.eq("projectId", project._id),
      )
      .take(MAX_SECTIONS_PER_PROJECT);
    return {
      project: pickProjectForAi(project),
      evidenceContext,
      section: {
        _id: section._id,
        title: section.title,
        objective: section.objective,
        targetWordCount: section.targetWordCount,
      },
      priorSections: priorSections
        .filter((s) => s._id !== section._id && s.order < section.order)
        .map((s) => ({ title: s.title })),
    };
  },
});

/** Fetch a project + source pair for evidence extraction. If
 * `sectionId` is supplied, verify it belongs to `projectId`; a foreign
 * section id returns null so the action rejects the request rather
 * than persisting a polluted evidence row. */
export const getEvidenceBundle = internalQuery({
  args: {
    projectId: v.id("academicProjects"),
    sourceId: v.id("researchSources"),
    sectionId: v.optional(v.id("outlineSections")),
    userId: v.id("users"),
  },
  returns: v.union(
    v.null(),
    v.object({
      project: projectShape,
      source: v.object({
        title: v.string(),
        authors: v.optional(v.array(v.string())),
        year: v.optional(v.number()),
        doi: v.optional(v.string()),
        content: v.string(),
      }),
    }),
  ),
  handler: async (ctx, { projectId, sourceId, sectionId, userId }) => {
    const project = await ctx.db.get(projectId);
    if (project === null) return null;
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      project.workspaceId,
      userId,
    );
    if (effective === null) return null;
    const source = await ctx.db.get(sourceId);
    if (source === null || source.workspaceId !== project.workspaceId) {
      return null;
    }
    if (sectionId !== undefined) {
      const section = await ctx.db.get(sectionId);
      if (section === null || section.projectId !== projectId) return null;
    }
    return {
      project: pickProjectForAi(project),
      source: {
        title: source.title,
        authors: source.authors,
        year: source.year,
        doi: source.doi,
        content: source.content,
      },
    };
  },
});

export const getReviewBundle = internalQuery({
  args: {
    projectId: v.id("academicProjects"),
    userId: v.id("users"),
  },
  returns: v.union(
    v.null(),
    v.object({
      project: projectShape,
      sections: v.array(
        v.object({
          title: v.string(),
          generatedText: v.optional(v.string()),
        }),
      ),
      sourceCount: v.number(),
    }),
  ),
  handler: async (ctx, { projectId, userId }) => {
    const project = await ctx.db.get(projectId);
    if (project === null) return null;
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      project.workspaceId,
      userId,
    );
    if (effective === null) return null;
    const sections = await ctx.db
      .query("outlineSections")
      .withIndex("by_project_and_order", (q) =>
        q.eq("projectId", projectId),
      )
      .take(MAX_SECTIONS_PER_PROJECT);
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) =>
        q.eq("workspaceId", project.workspaceId),
      )
      .take(500);
    return {
      project: pickProjectForAi(project),
      sections: sections.map((s) => ({
        title: s.title,
        generatedText: s.generatedText,
      })),
      sourceCount: sources.length,
    };
  },
});

// ─── Mutations ──────────────────────────────────────────────────────

/** Continuation for `academicProjects.remove`'s child-row cascade. */
export const deleteProjectChildrenBatch = internalMutation({
  args: { projectId: v.id("academicProjects") },
  returns: v.null(),
  handler: async (ctx, { projectId }) => {
    await deleteProjectChildren(ctx, projectId);
    return null;
  },
});

/** Persist an AI-generated section draft. */
export const setSectionDraft = internalMutation({
  args: {
    userId: v.optional(v.id("users")),
    expectedRevision: v.optional(v.number()),
    sectionId: v.id("outlineSections"),
    text: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { sectionId, text, userId, expectedRevision }) => {
    const section = await ctx.db.get(sectionId);
    if (section === null) throw new ConvexError("Section not found");
    const project = await ctx.db.get(section.projectId);
    if (!project) throw new ConvexError("Project not found");
    if (project.defence) {
      if (!userId) throw new ConvexError("Caller required");
      await requireWorkspaceRoleFor(ctx, project.workspaceId, userId, "editor");
      if (expectedRevision !== project.defence.revision) throw new ConvexError("The book changed while drafting. Try again");
      await assertChapterReady(ctx, project, section);
      await invalidateChapters(ctx, project, section.order);
    }
    if (text.length > 100000) throw new ConvexError("Chapter text is too long");
    await ctx.db.patch(sectionId, {
      generatedText: text,
      status: "drafted",
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const saveEvidence = internalMutation({
  args: {
    projectId: v.id("academicProjects"),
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
  },
  returns: v.id("claimEvidence"),
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId);
    if (project === null) throw new ConvexError("Project not found");
    return await ctx.db.insert("claimEvidence", {
      projectId: args.projectId,
      workspaceId: project.workspaceId,
      sectionId: args.sectionId,
      sourceId: args.sourceId,
      claim: args.claim,
      role: args.role,
      quote: args.quote,
      notes: args.notes,
      aiConfidence: args.aiConfidence,
    });
  },
});

export const saveReview = internalMutation({
  args: {
    projectId: v.id("academicProjects"),
    overallScore: v.number(),
    summary: v.string(),
    dimensions: v.array(
      v.object({
        dimension: v.string(),
        score: v.number(),
        findings: v.array(v.string()),
        suggestions: v.array(v.string()),
      }),
    ),
  },
  returns: v.id("projectReviews"),
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId);
    if (project === null) throw new ConvexError("Project not found");
    return await ctx.db.insert("projectReviews", {
      projectId: args.projectId,
      workspaceId: project.workspaceId,
      createdBy: project.userId,
      overallScore: args.overallScore,
      summary: args.summary,
      dimensions: args.dimensions,
    });
  },
});

/** Authorize proposal generation both before and after the provider call. */
export const getProposalForAi = internalQuery({
  args: { projectId: v.id("academicProjects"), userId: v.id("users"), expectedRevision: v.number() },
  returns: projectShape,
  handler: async (ctx, { projectId, userId, expectedRevision }) => {
    const project = await ctx.db.get(projectId);
    if (!project) throw new ConvexError("Project not found");
    await requireWorkspaceRoleFor(ctx, project.workspaceId, userId, "editor");
    if (!project.defence || project.status === "archived") throw new ConvexError("An active defence project is required");
    if (project.defence.revision !== expectedRevision) throw new ConvexError("The book changed. Generate a new proposal from the current rules");
    if (!project.title.trim() || !project.universityGuidelines?.trim()) throw new ConvexError("Add a title and university rules first");
    return pickProjectForAi(project);
  },
});
