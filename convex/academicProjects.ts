import { proposalDraftValue, savedProposalDraft, validateProposalDraft } from "./proposalDraft";
import { assertNoEvidenceGaps, defenceValidator, defenceChapters, chaptersFor, invalidateChapters, validateResearchData, resultsStart } from "./defenceWorkflow";
import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { components, internal } from "./_generated/api";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireDocumentQuota } from "./billing/resourceQuota";
import { deleteAllVersions } from "./versions";
import {
  requireWorkspaceRole,
  resolveEffectiveWorkspaceRole,
} from "./workspaces";

/** Sections per project are small (~50); this caps every read of them. */
export const MAX_SECTIONS_PER_PROJECT = 500;

/**
 * Academic writing projects. Ownership follows workspace RBAC:
 * viewers can list + get, editors can create/update, admins can
 * delete. Every project ties back to a workspace so the AI context
 * builder can inherit workspace-level prompts.
 *
 * Config fields (role, level, field, questions, requirements, etc.)
 * are all optional so users can create a project stub and fill it
 * in over time. The `status` state machine follows draft → in-progress
 * → review → complete, with `archived` as a lateral state that hides
 * the project from the main list.
 */

const academicLevel = v.union(
  v.literal("high-school"),
  v.literal("undergrad"),
  v.literal("masters"),
  v.literal("phd"),
  v.literal("professional"),
);

const status = v.union(
  v.literal("draft"),
  v.literal("in-progress"),
  v.literal("review"),
  v.literal("complete"),
  v.literal("archived"),
);

const projectShape = v.object({
  proposalDraft: v.optional(savedProposalDraft),
  defence: v.optional(defenceValidator),
  _id: v.id("academicProjects"),
  _creationTime: v.number(),
  workspaceId: v.id("workspaces"),
  userId: v.id("users"),
  documentId: v.optional(v.id("documents")),
  title: v.string(),
  status,
  role: v.optional(v.string()),
  academicLevel: v.optional(academicLevel),
  fieldOfStudy: v.optional(v.string()),
  specialization: v.optional(v.string()),
  researchInterests: v.optional(v.array(v.string())),
  researchTopic: v.optional(v.string()),
  researchQuestions: v.optional(v.array(v.string())),
  researchObjectives: v.optional(v.array(v.string())),
  researchHypothesis: v.optional(v.string()),
  startDate: v.optional(v.number()),
  endDate: v.optional(v.number()),
  methodology: v.optional(v.string()),
  documentType: v.optional(v.string()),
  targetWordCount: v.optional(v.number()),
  requiredSourceCount: v.optional(v.number()),
  sourceQualityNotes: v.optional(v.string()),
  requiredSections: v.optional(v.array(v.string())),
  universityGuidelines: v.optional(v.string()),
  supervisorInstructions: v.optional(v.string()),
  customInstructions: v.optional(v.string()),
  archivedAt: v.optional(v.number()),
  updatedAt: v.number(),
});

async function requireProjectAccess(
  ctx: QueryCtx | MutationCtx,
  projectId: Id<"academicProjects">,
  minimum: "viewer" | "editor" | "admin",
): Promise<{ project: Doc<"academicProjects">; userId: Id<"users"> }> {
  const project = await ctx.db.get(projectId);
  if (project === null) throw new ConvexError("Project not found");
  const { userId } = await requireWorkspaceRole(
    ctx,
    project.workspaceId,
    minimum,
  );
  return { project, userId };
}

export { requireProjectAccess };

// ─── Queries ────────────────────────────────────────────────────────

export const listForWorkspace = query({
  args: {
    workspaceId: v.id("workspaces"),
    includeArchived: v.optional(v.boolean()),
  },
  returns: v.array(projectShape),
  handler: async (ctx, { workspaceId, includeArchived }) => {
    await requireWorkspaceRole(ctx, workspaceId, "viewer");
    const rows = await ctx.db
      .query("academicProjects")
      .withIndex("by_workspace_and_updated", (q) =>
        q.eq("workspaceId", workspaceId),
      )
      .order("desc")
      .take(200);
    const filtered = includeArchived
      ? rows
      : rows.filter((r) => r.status !== "archived");
    return filtered.map(reshape);
  },
});

export const get = query({
  args: { projectId: v.id("academicProjects") },
  returns: v.union(v.null(), projectShape),
  handler: async (ctx, { projectId }) => {
    const project = await ctx.db.get(projectId);
    if (project === null) return null;
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      project.workspaceId,
      userId,
    );
    if (effective === null) return null;
    return reshape(project);
  },
});

function reshape(project: Doc<"academicProjects">) {
  return {
    proposalDraft: project.proposalDraft,
    defence: project.defence,
    _id: project._id,
    _creationTime: project._creationTime,
    workspaceId: project.workspaceId,
    userId: project.userId,
    documentId: project.documentId,
    title: project.title,
    status: project.status,
    role: project.role,
    academicLevel: project.academicLevel,
    fieldOfStudy: project.fieldOfStudy,
    specialization: project.specialization,
    researchInterests: project.researchInterests,
    researchTopic: project.researchTopic,
    researchQuestions: project.researchQuestions,
    researchObjectives: project.researchObjectives,
    researchHypothesis: project.researchHypothesis,
    startDate: project.startDate,
    endDate: project.endDate,
    methodology: project.methodology,
    documentType: project.documentType,
    targetWordCount: project.targetWordCount,
    requiredSourceCount: project.requiredSourceCount,
    sourceQualityNotes: project.sourceQualityNotes,
    requiredSections: project.requiredSections,
    universityGuidelines: project.universityGuidelines,
    supervisorInstructions: project.supervisorInstructions,
    customInstructions: project.customInstructions,
    archivedAt: project.archivedAt,
    updatedAt: project.updatedAt,
  };
}

// ─── Mutations ──────────────────────────────────────────────────────

/**
 * Create a project stub. Only `workspaceId` + `title` required; the
 * rest gets filled in via `update`. Auto-creates a companion
 * document that the editor + outline generator write into.
 */
export const create = mutation({
  args: {
    defence: v.optional(v.object({ chapters: v.union(v.literal(5), v.literal(7)), rules: v.string() })),
    workspaceId: v.id("workspaces"),
    title: v.string(),
  },
  returns: v.id("academicProjects"),
  handler: async (ctx, { workspaceId, title, defence }) => {
    const { userId } = await requireWorkspaceRole(ctx, workspaceId, "editor");
    if (defence && (!title.trim() || !defence.rules.trim() || defence.rules.length > 16000 || title.length > 500)) throw new ConvexError("Provide a title and university rules (up to 16,000 characters)");
    // The companion document counts against the plan's document cap.
    await requireDocumentQuota(ctx, userId);
    const trimmed = title.trim() || "Untitled project";
    // Create a companion document so the writer has somewhere to
    // draft immediately. The outline generator populates its
    // content later.
    const documentId = await ctx.db.insert("documents", {
      userId,
      workspaceId,
      title: trimmed,
      contentJson: JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph" }],
      }),
      updatedAt: Date.now(),
    });
    const now = Date.now();
    const projectId = await ctx.db.insert("academicProjects", {
      defence: defence ? { chapters: defence.chapters, studyType: "empirical", planConfirmed: false, revision: 0 } : undefined,
      universityGuidelines: defence?.rules.trim(),
      documentType: defence ? "Defence book" : undefined,
      role: defence ? "Student" : undefined,
      workspaceId,
      userId,
      documentId,
      title: trimmed,
      status: "draft",
      updatedAt: now,
    });
    if (defence) {
      for (const [order, chapter] of defenceChapters(defence.chapters).entries()) {
        await ctx.db.insert("outlineSections", { projectId, workspaceId, order,
          title: chapter, status: "outline", updatedAt: now });
      }
    }
    await ctx.db.patch(documentId, { projectId });
    return projectId;
  },
});

const updateArgs = {
  projectId: v.id("academicProjects"),
  patch: v.object({
    title: v.optional(v.string()),
    status: v.optional(status),
    role: v.optional(v.union(v.string(), v.null())),
    academicLevel: v.optional(v.union(academicLevel, v.null())),
    fieldOfStudy: v.optional(v.union(v.string(), v.null())),
    specialization: v.optional(v.union(v.string(), v.null())),
    researchInterests: v.optional(v.union(v.array(v.string()), v.null())),
    researchTopic: v.optional(v.union(v.string(), v.null())),
    researchQuestions: v.optional(v.union(v.array(v.string()), v.null())),
    researchObjectives: v.optional(v.union(v.array(v.string()), v.null())),
    researchHypothesis: v.optional(v.union(v.string(), v.null())),
    startDate: v.optional(v.union(v.number(), v.null())),
    endDate: v.optional(v.union(v.number(), v.null())),
    methodology: v.optional(v.union(v.string(), v.null())),
    documentType: v.optional(v.union(v.string(), v.null())),
    targetWordCount: v.optional(v.union(v.number(), v.null())),
    requiredSourceCount: v.optional(v.union(v.number(), v.null())),
    sourceQualityNotes: v.optional(v.union(v.string(), v.null())),
    requiredSections: v.optional(v.union(v.array(v.string()), v.null())),
    universityGuidelines: v.optional(v.union(v.string(), v.null())),
    supervisorInstructions: v.optional(v.union(v.string(), v.null())),
    customInstructions: v.optional(v.union(v.string(), v.null())),
  }),
};

/**
 * PATCH-style update. Absent fields keep their values; explicit
 * null clears them. Empty strings are treated as unset.
 */
export const update = mutation({
  args: updateArgs,
  returns: v.null(),
  handler: async (ctx, { projectId, patch }) => {
    const { project } = await requireProjectAccess(ctx, projectId, "editor");
    if (project.defence) {
      if (patch.status === "complete") throw new ConvexError("Complete the chapter approvals before preparing the book");
      await invalidateChapters(ctx, project);
    }
    // Build the DB patch, resolving null / "" → undefined.
    const dbPatch: Record<string, unknown> = { updatedAt: Date.now() };
    for (const [key, raw] of Object.entries(patch)) {
      if (raw === undefined) continue;
      if (raw === null) {
        dbPatch[key] = undefined;
      } else if (typeof raw === "string") {
        const trimmed = raw.trim();
        dbPatch[key] = trimmed.length === 0 ? undefined : trimmed;
      } else if (Array.isArray(raw)) {
        dbPatch[key] = raw.length === 0 ? undefined : raw;
      } else {
        dbPatch[key] = raw;
      }
    }
    // Keep companion document title in sync when the project renames.
    if (
      typeof patch.title === "string" &&
      patch.title.trim().length > 0 &&
      project.documentId
    ) {
      await ctx.db.patch(project.documentId, {
        title: patch.title.trim(),
        updatedAt: Date.now(),
      });
    }
    if (project.defence) dbPatch.defence = { ...project.defence, planConfirmed: false, data: undefined, revision: project.defence.revision + 1 };
    await ctx.db.patch(project._id, dbPatch);
    return null;
  },
});

/**
 * Archive vs delete: archive is a soft toggle (`status: "archived"`
 * + `archivedAt` set), preserving the project in the DB. Delete is
 * a hard cascade removing outlines, evidence, reviews, and the
 * companion document.
 */
export const archive = mutation({
  args: {
    projectId: v.id("academicProjects"),
    archived: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { projectId, archived }) => {
    const { project } = await requireProjectAccess(ctx, projectId, "editor");
    await ctx.db.patch(project._id, {
      status: archived ? "archived" : "draft",
      archivedAt: archived ? Date.now() : undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** The project's documents, newest first. */
export const listDocuments = query({
  args: { projectId: v.id("academicProjects") },
  returns: v.array(
    v.object({ _id: v.id("documents"), title: v.string(), updatedAt: v.number() }),
  ),
  handler: async (ctx, { projectId }) => {
    await requireProjectAccess(ctx, projectId, "viewer");
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(100);
    return docs
      .map((d) => ({ _id: d._id, title: d.title, updatedAt: d.updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
});

export const remove = mutation({
  args: { projectId: v.id("academicProjects") },
  returns: v.null(),
  handler: async (ctx, { projectId }) => {
    const { project } = await requireProjectAccess(ctx, projectId, "editor");
    // The project's other documents (chapters, proposal, ...) are the
    // writer's work: unlink them rather than delete.
    const members = await ctx.db
      .query("documents")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .take(500);
    for (const d of members) {
      if (d._id !== project.documentId) {
        await ctx.db.patch(d._id, { projectId: undefined });
      }
    }
    // Companion document goes too — it was created by this project.
    if (project.documentId) {
      const doc = await ctx.db.get(project.documentId);
      if (doc !== null) {
        await deleteAllVersions(ctx, doc._id);
        await ctx.runMutation(components.prosemirrorSync.lib.deleteDocument, {
          id: doc._id,
        });
        await ctx.db.delete(doc._id);
      }
    }
    await ctx.db.delete(project._id);
    // Cascade: outline sections, evidence rows, review history. One
    // bounded batch inline; the rest in scheduled continuations.
    await deleteProjectChildren(ctx, project._id);
    return null;
  },
});

const CASCADE_BATCH = 500;

/**
 * Delete one bounded batch of a (deleted) project's child rows and
 * schedule a continuation if any remain.
 */
export async function deleteProjectChildren(
  ctx: MutationCtx,
  projectId: Id<"academicProjects">,
): Promise<void> {
  let budget = CASCADE_BATCH;
  const evidence = await ctx.db
    .query("claimEvidence")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(budget);
  for (const e of evidence) await ctx.db.delete(e._id);
  budget -= evidence.length;
  const sections = await ctx.db
    .query("outlineSections")
    .withIndex("by_project_and_order", (q) => q.eq("projectId", projectId))
    .take(budget);
  for (const s of sections) await ctx.db.delete(s._id);
  budget -= sections.length;
  const reviews = await ctx.db
    .query("projectReviews")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(budget);
  for (const r of reviews) await ctx.db.delete(r._id);
  budget -= reviews.length;
  if (budget === 0) {
    await ctx.scheduler.runAfter(
      0,
      internal.academicProjectsInternal.deleteProjectChildrenBatch,
      { projectId },
    );
  }
}

/**
 * Duplicate a project: copies every field except title (gets
 * "(copy)" appended) and creates a fresh companion document. The
 * new project starts in `draft` status regardless of the source's
 * status. Outline sections copy over; evidence + reviews do not.
 */
export const duplicate = mutation({
  args: { projectId: v.id("academicProjects") },
  returns: v.id("academicProjects"),
  handler: async (ctx, { projectId }) => {
    const { project, userId } = await requireProjectAccess(
      ctx,
      projectId,
      "editor",
    );
    await requireDocumentQuota(ctx, userId);
    const newDocumentId = await ctx.db.insert("documents", {
      userId,
      workspaceId: project.workspaceId,
      title: `${project.title} (copy)`,
      contentJson: JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph" }],
      }),
      updatedAt: Date.now(),
    });
    const now = Date.now();
    const {
      _id: _ignoreId,
      _creationTime: _ignoreTime,
      documentId: _ignoreDoc,
      archivedAt: _ignoreArchivedAt,
      title,
      status: _ignoreStatus,
      updatedAt: _ignoreUpdated,
      ...rest
    } = project;
    void _ignoreId;
    void _ignoreTime;
    void _ignoreDoc;
    void _ignoreArchivedAt;
    void _ignoreStatus;
    void _ignoreUpdated;
    const newProjectId = await ctx.db.insert("academicProjects", {
      ...rest,
      proposalDraft: undefined,
      defence: project.defence ? { ...project.defence, data: undefined, planConfirmed: false, revision: 0 } : undefined,
      title: `${title} (copy)`,
      documentId: newDocumentId,
      status: "draft",
      updatedAt: now,
    });
    await ctx.db.patch(newDocumentId, { projectId: newProjectId });
    // Copy outline sections. IDs change; parentId links are rebuilt
    // via a source→copy map.
    const sections = await ctx.db
      .query("outlineSections")
      .withIndex("by_project_and_order", (q) =>
        q.eq("projectId", project._id),
      )
      .take(MAX_SECTIONS_PER_PROJECT);
    const idMap = new Map<
      Id<"outlineSections">,
      Id<"outlineSections">
    >();
    for (const s of sections) {
      const newId = await ctx.db.insert("outlineSections", {
        projectId: newProjectId,
        workspaceId: project.workspaceId,
        order: s.order,
        title: s.title,
        objective: s.objective,
        targetWordCount: s.targetWordCount,
        generatedText: undefined, // fresh draft
        status: "outline",
        updatedAt: now,
        // parentId patched in the second pass once we know all new ids.
      });
      idMap.set(s._id, newId);
    }
    for (const s of sections) {
      if (s.parentId === undefined) continue;
      const newParentId = idMap.get(s.parentId);
      const newSectionId = idMap.get(s._id);
      if (newParentId !== undefined && newSectionId !== undefined) {
        await ctx.db.patch(newSectionId, { parentId: newParentId });
      }
    }
    return newProjectId;
  },
});

/**
 * Project progress: fraction of outline sections marked `drafted`
 * or `reviewed`, plus rolled-up word count vs target. Used by the
 * project dashboard cards.
 */
export const progress = query({
  args: { projectId: v.id("academicProjects") },
  returns: v.union(
    v.null(),
    v.object({
      totalSections: v.number(),
      draftedSections: v.number(),
      reviewedSections: v.number(),
      totalWords: v.number(),
      targetWordCount: v.optional(v.number()),
      sourceCount: v.number(),
      requiredSourceCount: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, { projectId }) => {
    const project = await ctx.db.get(projectId);
    if (project === null) return null;
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      project.workspaceId,
      userId,
    );
    if (effective === null) return null;
    const sections = await ctx.db
      .query("outlineSections")
      .withIndex("by_project_and_order", (q) => q.eq("projectId", projectId))
      .take(MAX_SECTIONS_PER_PROJECT);
    const drafted = sections.filter(
      (s) => s.status === "drafted" || s.status === "reviewed",
    ).length;
    const reviewed = sections.filter((s) => s.status === "reviewed").length;
    // Word count from generated section text as a proxy — the main
    // doc might be edited independently but the section drafts are
    // the AI's contribution and where the target-tracking is anchored.
    const totalWords = sections.reduce((acc, s) => {
      const t = s.generatedText ?? "";
      return acc + (t.trim().length === 0 ? 0 : t.trim().split(/\s+/).length);
    }, 0);
    // Sources: count researchSources in the workspace since sources
    // are workspace-scoped rather than project-scoped.
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) =>
        q.eq("workspaceId", project.workspaceId),
      )
      .take(500);
    return {
      totalSections: sections.length,
      draftedSections: drafted,
      reviewedSections: reviewed,
      totalWords,
      targetWordCount: project.targetWordCount,
      sourceCount: sources.length,
      requiredSourceCount: project.requiredSourceCount,
    };
  },
});


export const confirmDefencePlan = mutation({
  args: { projectId: v.id("academicProjects"), expectedRevision: v.number(),
    studyType: v.union(v.literal("empirical"), v.literal("literature")),
    objectives: v.array(v.string()), questions: v.array(v.string()), methodology: v.string(),
    chapterTitles: v.array(v.string()), },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { project } = await requireProjectAccess(ctx, args.projectId, "editor");
    if (!project.defence || project.status === "archived") throw new ConvexError("An active defence project is required");
    if (project.defence.revision !== args.expectedRevision) throw new ConvexError("The book changed. Review the current plan and evidence before confirming again");
    if (!project.universityGuidelines?.trim()) throw new ConvexError("Add the university rules before confirming the plan");
    const validList = (list: string[], max: number) => list.length > 0 && list.length <= max && list.every(x => x.trim().length > 0 && x.length <= 1000);
    if (!validList(args.objectives, 10) || !validList(args.questions, 10) || !args.methodology.trim() || args.methodology.length > 8000 ||
        args.chapterTitles.length !== project.defence.chapters || !validList(args.chapterTitles, 7)) throw new ConvexError("Provide objectives, questions, methodology, and a title for every chapter");
    if (args.objectives.length !== args.questions.length || [...args.objectives, ...args.questions].some(x => /[\r\n]/.test(x))) {
      throw new ConvexError("Provide one single-line research question for each single-line objective");
    }
    const chapters = await chaptersFor(ctx, project);
    await invalidateChapters(ctx, project);
    for (const chapter of chapters) await ctx.db.patch(chapter._id, { title: args.chapterTitles[chapter.order].trim() });
    await ctx.db.patch(project._id, {
      researchObjectives: args.objectives.map(x => x.trim()), researchQuestions: args.questions.map(x => x.trim()),
      methodology: args.methodology.trim(), requiredSections: args.chapterTitles.map(x => x.trim()),
      defence: { ...project.defence, studyType: args.studyType, planConfirmed: true,
        data: undefined,
        revision: project.defence.revision + 1 }, updatedAt: Date.now(),
    });
    return null;
  },
});

export const recordDefenceData = mutation({
  args: { projectId: v.id("academicProjects"), sourceId: v.id("researchSources"), analysis: v.string(), attested: v.boolean(), expectedRevision: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { project, userId } = await requireProjectAccess(ctx, args.projectId, "editor");
    if (!project.defence?.planConfirmed || project.status === "archived") throw new ConvexError("Confirm the research plan first");
    if (project.defence.revision !== args.expectedRevision) throw new ConvexError("The book changed. Review the current plan and evidence before confirming again");
    if (!args.attested || !args.analysis.trim() || args.analysis.length > 12000) throw new ConvexError("Confirm the evidence is genuine and provide analysis notes (up to 12,000 characters)");
    const defence = { ...project.defence, revision: project.defence.revision + 1,
      data: { sourceId: args.sourceId, analysis: args.analysis.trim(), confirmedBy: userId, confirmedAt: Date.now() } };
    await validateResearchData(ctx, { ...project, defence });
    await invalidateChapters(ctx, project, resultsStart(defence.chapters));
    await ctx.db.patch(project._id, { defence });
    return null;
  },
});

export const prepareDefenceBook = mutation({
  args: { projectId: v.id("academicProjects") }, returns: v.string(),
  handler: async (ctx, { projectId }) => {
    const { project } = await requireProjectAccess(ctx, projectId, "editor");
    if (!project.defence?.planConfirmed || project.status === "archived") throw new ConvexError("Confirm an active research plan first");
    await validateResearchData(ctx, project);
    const chapters = await chaptersFor(ctx, project);
    if (chapters.some(s => s.approvedAt === undefined || !s.generatedText?.trim())) throw new ConvexError("Review and approve every chapter before preparing the book");
    for (const chapter of chapters) assertNoEvidenceGaps(chapter.generatedText!);
    await ctx.db.patch(projectId, { status: "complete", updatedAt: Date.now() });
    return [project.title, ...chapters.map(s => `Chapter ${s.order + 1}: ${s.title}\n\n${s.generatedText}`)].join("\n\n");
  },
});

/** Saving work in progress never confirms a plan or changes chapter approvals. */
export const saveProposalDraft = mutation({
  args: { projectId: v.id("academicProjects"), expectedVersion: v.number(), value: proposalDraftValue },
  returns: v.number(),
  handler: async (ctx, { projectId, expectedVersion, value }) => {
    const { project } = await requireProjectAccess(ctx, projectId, "editor");
    if (!project.defence || project.status === "archived") throw new ConvexError("An active defence project is required");
    if ((project.proposalDraft?.version ?? 0) !== expectedVersion) throw new ConvexError("Another session saved this proposal draft. Your local edits are preserved; review the saved draft before replacing it");
    validateProposalDraft(value);
    if (value.chapterTitles.length !== project.defence.chapters) throw new ConvexError("Include every chapter title");
    const version = expectedVersion + 1;
    await ctx.db.patch(projectId, { proposalDraft: { version, value } });
    return version;
  },
});
