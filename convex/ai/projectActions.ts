"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { startAiRun } from "./pipeline";
import { generateAndFinish } from "./providers";
import { getPrompt } from "./prompts";
import {
  parseEvidenceJson,
  parseOutlineJson,
  parseReviewJson,
} from "./projectActionsParse";

/**
 * Project-scoped AI actions:
 *   - generateOutline: build a hierarchical section list from the
 *     project spec, replace existing outline atomically
 *   - draftSection: write a specific section using the project
 *     preamble + section objective + word-count target
 *   - extractEvidence: analyze a research source against a claim,
 *     categorize as supporting/conflicting/gap/context
 *   - generateReview: produce a multi-dimensional quality report
 *
 * All four run through the shared AI pipeline (ai/pipeline.ts) via
 * `generateAndFinish` (providers.ts). They read project + source data via internal
 * queries to keep the ctx.db access on the default runtime.
 */

// ─── Shared helpers ─────────────────────────────────────────────────

function buildProjectSpec(project: {
  title: string;
  role?: string;
  academicLevel?: string;
  fieldOfStudy?: string;
  specialization?: string;
  researchInterests?: string[];
  researchTopic?: string;
  researchQuestions?: string[];
  researchObjectives?: string[];
  researchHypothesis?: string;
  methodology?: string;
  documentType?: string;
  targetWordCount?: number;
  requiredSourceCount?: number;
  requiredSections?: string[];
  universityGuidelines?: string;
  supervisorInstructions?: string;
  customInstructions?: string;
}): string {
  const bits: string[] = [];
  bits.push(`Title: ${project.title}`);
  if (project.documentType) bits.push(`Document type: ${project.documentType}`);
  if (project.academicLevel)
    bits.push(`Academic level: ${project.academicLevel}`);
  if (project.role) bits.push(`Writer role: ${project.role}`);
  if (project.fieldOfStudy) bits.push(`Field: ${project.fieldOfStudy}`);
  if (project.specialization)
    bits.push(`Specialization: ${project.specialization}`);
  if (project.researchInterests?.length)
    bits.push(`Research interests: ${project.researchInterests.join(", ")}`);
  if (project.researchTopic) bits.push(`Topic: ${project.researchTopic}`);
  if (project.researchQuestions?.length) {
    bits.push(
      `Research questions:\n${project.researchQuestions.map((q) => `- ${q}`).join("\n")}`,
    );
  }
  if (project.researchObjectives?.length) {
    bits.push(
      `Objectives:\n${project.researchObjectives.map((o) => `- ${o}`).join("\n")}`,
    );
  }
  if (project.researchHypothesis)
    bits.push(`Hypothesis: ${project.researchHypothesis}`);
  if (project.methodology) bits.push(`Methodology: ${project.methodology}`);
  if (project.targetWordCount)
    bits.push(`Target word count: ${project.targetWordCount}`);
  if (project.requiredSourceCount)
    bits.push(`Required sources: ${project.requiredSourceCount}`);
  if (project.requiredSections?.length) {
    bits.push(`Required sections: ${project.requiredSections.join(", ")}`);
  }
  if (project.universityGuidelines) {
    bits.push(`University guidelines: ${project.universityGuidelines}`);
  }
  if (project.supervisorInstructions) {
    bits.push(`Supervisor: ${project.supervisorInstructions}`);
  }
  if (project.customInstructions) {
    bits.push(`Custom AI instructions: ${project.customInstructions}`);
  }
  return bits.join("\n\n");
}

// ─── generateOutline ────────────────────────────────────────────────

export const generateOutline = action({
  args: { projectId: v.id("academicProjects") },
  returns: v.object({
    sectionCount: v.number(),
    model: v.string(),
    latencyMs: v.number(),
  }),
  handler: async (
    ctx,
    { projectId },
  ): Promise<{ sectionCount: number; model: string; latencyMs: number }> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const project = await ctx.runQuery(
      internal.academicProjectsInternal.getForAi,
      { projectId, userId },
    );
    if (project === null) throw new ConvexError("Project not found or unauthorized");

    const spec = buildProjectSpec(project);
    const prompt = getPrompt("project.outline.v1");
    const run = await startAiRun(ctx, {
      userId,
      workspaceId: project.workspaceId,
      feature: "project-outline",
      intent: "outline",
      prompt,
      textLength: spec.length,
      context: {},
    });
    const { value, result, latencyMs } = await generateAndFinish(
      run,
      {
        system: prompt.system,
        prompt: prompt.user(spec),
        maxTokens: 2000,
      },
      async (text): Promise<number> => {
        const parsed = parseOutlineJson(text);
        if (parsed.length === 0) throw new ConvexError("Model returned no sections");
        return await ctx.runMutation(internal.outlines.replaceAll, {
          projectId,
          userId,
          sections: parsed,
        });
      },
    );
    return { sectionCount: value, model: result.model, latencyMs };
  },
});

// ─── draftSection ───────────────────────────────────────────────────

export const draftSection = action({
  args: { sectionId: v.id("outlineSections") },
  returns: v.object({
    words: v.number(),
    model: v.string(),
    latencyMs: v.number(),
  }),
  handler: async (
    ctx,
    { sectionId },
  ): Promise<{ words: number; model: string; latencyMs: number }> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const bundle = await ctx.runQuery(
      internal.academicProjectsInternal.getSectionForAi,
      { sectionId, userId },
    );
    if (bundle === null)
      throw new ConvexError("Section not found or unauthorized");
    const { project, section, priorSections } = bundle;
    const spec = [
      buildProjectSpec(project),
      `\nCurrent section to draft:`,
      `- Title: ${section.title}`,
      section.objective ? `- Objective: ${section.objective}` : "",
      section.targetWordCount
        ? `- Target word count: ${section.targetWordCount}`
        : "",
      priorSections.length > 0
        ? `\nSections already drafted (for continuity — do NOT repeat them):\n${priorSections
            .map((s: { title: string }) => `- ${s.title}`)
            .join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const prompt = getPrompt("project.section.v1");
    const run = await startAiRun(ctx, {
      userId,
      workspaceId: project.workspaceId,
      feature: "project-section",
      intent: "expand",
      prompt,
      textLength: spec.length,
      context: { includeResearch: true },
    });
    const { value, result, latencyMs } = await generateAndFinish(
      run,
      {
        system: prompt.system,
        prompt: prompt.user(spec),
        maxTokens: Math.min(4000, (section.targetWordCount ?? 500) * 6),
      },
      async (text): Promise<number> => {
        await ctx.runMutation(
          internal.academicProjectsInternal.setSectionDraft,
          { sectionId, text },
        );
        return text.trim().split(/\s+/).length;
      },
    );
    return { words: value, model: result.model, latencyMs };
  },
});

// ─── extractEvidence ────────────────────────────────────────────────

type EvidenceResult = {
  evidenceId: Id<"claimEvidence"> | null;
  role: "supporting" | "conflicting" | "gap" | "context" | "unrelated";
  quote: string;
  confidence: number;
};

export const extractEvidence = action({
  args: {
    projectId: v.id("academicProjects"),
    sectionId: v.optional(v.id("outlineSections")),
    sourceId: v.id("researchSources"),
    claim: v.string(),
  },
  returns: v.object({
    evidenceId: v.union(v.id("claimEvidence"), v.null()),
    role: v.union(
      v.literal("supporting"),
      v.literal("conflicting"),
      v.literal("gap"),
      v.literal("context"),
      v.literal("unrelated"),
    ),
    quote: v.string(),
    confidence: v.number(),
  }),
  handler: async (ctx, args): Promise<EvidenceResult> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const bundle = await ctx.runQuery(
      internal.academicProjectsInternal.getEvidenceBundle,
      {
        projectId: args.projectId,
        sourceId: args.sourceId,
        sectionId: args.sectionId,
        userId,
      },
    );
    if (bundle === null)
      throw new ConvexError("Project, source, or section not accessible");
    const { project, source } = bundle;
    const spec = [
      `Claim from the draft:`,
      `"${args.claim.trim()}"`,
      ``,
      `Research source:`,
      `Title: ${source.title}`,
      source.authors?.length ? `Authors: ${source.authors.join(", ")}` : "",
      source.year ? `Year: ${source.year}` : "",
      source.doi ? `DOI: ${source.doi}` : "",
      ``,
      `Source content (excerpt):`,
      source.content.slice(0, 4000),
    ]
      .filter(Boolean)
      .join("\n");

    const prompt = getPrompt("project.evidence.v1");
    const run = await startAiRun(ctx, {
      userId,
      workspaceId: project.workspaceId,
      feature: "project-evidence",
      intent: "ask",
      prompt,
      textLength: spec.length,
      context: {},
    });
    const { value } = await generateAndFinish(
      run,
      {
        system: prompt.system,
        prompt: prompt.user(spec),
        maxTokens: 512,
      },
      async (text): Promise<EvidenceResult> => {
        const parsed = parseEvidenceJson(text);
        if (parsed.role === "unrelated") {
          return {
            evidenceId: null,
            role: "unrelated" as const,
            quote: "",
            confidence: parsed.confidence,
          };
        }
        // Explicit annotation breaks the circular type inference where
        // the action's return validator references `v.id("claimEvidence")`
        // which in turn tries to look up this file's exports.
        const evidenceId: Id<"claimEvidence"> = await ctx.runMutation(
          internal.academicProjectsInternal.saveEvidence,
          {
            projectId: args.projectId,
            sectionId: args.sectionId,
            sourceId: args.sourceId,
            claim: args.claim,
            role: parsed.role,
            quote: parsed.quote,
            notes: parsed.notes,
            aiConfidence: parsed.confidence,
          },
        );
        return {
          evidenceId,
          role: parsed.role,
          quote: parsed.quote,
          confidence: parsed.confidence,
        };
      },
    );
    return value;
  },
});

// ─── generateReview ─────────────────────────────────────────────────

export const generateReview = action({
  args: { projectId: v.id("academicProjects") },
  returns: v.id("projectReviews"),
  handler: async (ctx, { projectId }): Promise<Id<"projectReviews">> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const bundle = await ctx.runQuery(
      internal.academicProjectsInternal.getReviewBundle,
      { projectId, userId },
    );
    if (bundle === null) throw new ConvexError("Project not found");
    const { project, sections, sourceCount } = bundle;

    const draftText = sections
      .filter((s) => (s.generatedText ?? "").trim().length > 0)
      .map(
        (s) => `## ${s.title}\n\n${s.generatedText ?? "(no draft yet)"}`,
      )
      .join("\n\n");
    if (draftText.length === 0) {
      throw new ConvexError(
        "No section drafts to review yet. Draft at least one section first.",
      );
    }

    const spec = [
      buildProjectSpec(project),
      `\nSaved research sources: ${sourceCount}`,
      `\nDraft (concatenated section text):\n\n${draftText.slice(0, 12_000)}`,
    ].join("\n");

    const prompt = getPrompt("project.review.v1");
    const run = await startAiRun(ctx, {
      userId,
      workspaceId: project.workspaceId,
      feature: "project-review",
      intent: "ask",
      prompt,
      textLength: spec.length,
      context: {},
    });
    const { value } = await generateAndFinish(
      run,
      {
        system: prompt.system,
        prompt: prompt.user(spec),
        maxTokens: 2000,
      },
      async (text): Promise<Id<"projectReviews">> => {
        const parsed = parseReviewJson(text);
        return await ctx.runMutation(
          internal.academicProjectsInternal.saveReview,
          {
            projectId,
            overallScore: parsed.overallScore,
            summary: parsed.summary,
            dimensions: parsed.dimensions,
          },
        );
      },
    );
    return value;
  },
});
