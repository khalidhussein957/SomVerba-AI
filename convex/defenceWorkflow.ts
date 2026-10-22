import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

export const defenceValidator = v.object({
  chapters: v.union(v.literal(5), v.literal(7)),
  studyType: v.union(v.literal("empirical"), v.literal("literature")),
  planConfirmed: v.boolean(),
  revision: v.number(),
  data: v.optional(v.object({
    sourceId: v.id("researchSources"), analysis: v.string(),
    confirmedBy: v.id("users"), confirmedAt: v.number(),
  })),
});
export const approvalFields = {
  approvedBy: v.optional(v.id("users")), approvedAt: v.optional(v.number()),
};
export function defenceChapters(count: 5 | 7) {
  return count === 5
    ? ["Introduction", "Literature review", "Methodology", "Results and discussion", "Conclusions and recommendations"]
    : ["Introduction", "Literature review", "Theoretical / conceptual framework", "Methodology", "Results", "Discussion", "Conclusions and recommendations"];
}
export const resultsStart = (count: 5 | 7) => count === 5 ? 3 : 4;

export async function chaptersFor(ctx: QueryCtx | MutationCtx, project: Doc<"academicProjects">) {
  const rows = await ctx.db.query("outlineSections")
    .withIndex("by_project_and_order", q => q.eq("projectId", project._id)).take(501);
  if (project.defence && (rows.length !== project.defence.chapters || rows.some((r, i) => r.parentId || r.order !== i))) {
    throw new ConvexError("The defence chapter structure needs repair");
  }
  return rows;
}

export async function validateResearchData(ctx: QueryCtx | MutationCtx, project: Doc<"academicProjects">) {
  const data = project.defence?.data;
  if (!data?.analysis.trim()) throw new ConvexError("Add your real research evidence and analysis before drafting results");
  const source = await ctx.db.get(data.sourceId);
  if (!source || source.workspaceId !== project.workspaceId || (source.documentId && source.documentId !== project.documentId)) {
    throw new ConvexError("The research evidence is missing or belongs to another document");
  }
  if (project.defence?.studyType === "empirical") {
    const file = source.fileId ? await ctx.db.get(source.fileId) : null;
    if (!file || file.workspaceId !== project.workspaceId || file.processingStatus !== "done") {
      throw new ConvexError("Empirical results require an uploaded, processed research or analysis report");
    }
  }
  return source;
}

export async function assertChapterReady(ctx: QueryCtx | MutationCtx, project: Doc<"academicProjects">, section: Doc<"outlineSections">) {
  if (!project.defence) return;
  if (project.status === "archived") throw new ConvexError("Unarchive this project before editing");
  if (!project.defence.planConfirmed) throw new ConvexError("Confirm your research plan and university chapter structure first");
  const chapters = await chaptersFor(ctx, project);
  if (chapters.some(c => c.order < section.order && c.approvedAt === undefined)) {
    throw new ConvexError("Approve the preceding chapters before continuing");
  }
  if (section.order >= resultsStart(project.defence.chapters)) await validateResearchData(ctx, project);
}

// Approval records apply to chapter drafts, not arbitrary copies in the editor.
// Every meaningful change increments the revision to reject stale AI completions.
export async function invalidateChapters(ctx: MutationCtx, project: Doc<"academicProjects">, from = 0) {
  if (!project.defence) return;
  for (const section of await chaptersFor(ctx, project)) {
    if (section.order >= from) await ctx.db.patch(section._id, {
      approvedAt: undefined, approvedBy: undefined,
      status: section.generatedText?.trim() ? "drafted" : "outline",
    });
  }
  await ctx.db.patch(project._id, {
    defence: { ...project.defence, revision: project.defence.revision + 1 },
    status: project.status === "archived" ? "archived" : "in-progress", updatedAt: Date.now(),
  });
}

export function assertNoEvidenceGaps(text: string) {
  if (/\[\s*EVIDENCE\s+NEEDED\s*\]/i.test(text)) {
    throw new ConvexError("Resolve all [EVIDENCE NEEDED] markers before approval or completion");
  }
}

export const proposalValidator = v.object({
  objectives: v.array(v.string()), questions: v.array(v.string()), methodology: v.string(),
  assumptions: v.array(v.string()), nextSteps: v.array(v.string()),
});
