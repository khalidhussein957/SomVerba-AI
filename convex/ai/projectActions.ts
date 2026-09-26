"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { estimateCostMicroUsd } from "./pricing";
import {
  classifyProviderError,
  friendlyErrorMessage,
} from "./providerErrors";
import { generateTextWithFallback } from "./providers";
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
 * All four use the same provider fallback + friendly-error pattern
 * as the Phase 4 actions. They read project + source data via
 * internal queries to keep the ctx.db access on the default runtime.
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
  handler: async (ctx, { projectId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const project = await ctx.runQuery(
      internal.academicProjectsInternal.getForAi,
      { projectId, userId },
    );
    if (project === null) throw new Error("Project not found or unauthorized");

    // Reserve a quota slot (small tier — outline is short output).
    const gate = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: buildProjectSpec(project).length,
      intent: "outline",
    });

    const prompt = getPrompt("project.outline.v1");
    const contextPreamble: string = await ctx.runQuery(
      internal.aiContext.buildPreambleForUser,
      { userId, workspaceId: project.workspaceId },
    );
    const start = Date.now();
    try {
      const result = await generateTextWithFallback({
        system: contextPreamble + prompt.system,
        prompt: prompt.user(buildProjectSpec(project)),
        model: gate.model,
        planKey: gate.planKey,
        maxTokens: 2000,
      });
      const parsed = parseOutlineJson(result.text);
      if (parsed.length === 0) {
        throw new Error("Model returned no sections");
      }
      const sectionCount: number = await ctx.runMutation(
        internal.outlines.replaceAll,
        {
          projectId,
          userId,
          sections: parsed,
        },
      );
      const latencyMs = Date.now() - start;
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: project.workspaceId,
        feature: "project-outline",
        model: result.model,
        tier: gate.tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
        status: "success",
        promptId: prompt.id,
        promptVersion: prompt.version,
        costMicroUsd: estimateCostMicroUsd(
          result.model,
          result.inputTokens,
          result.outputTokens,
        ),
      });
      return { sectionCount, model: result.model, latencyMs };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const kind = classifyProviderError(err);
      await ctx.runMutation(internal.ai.quota.refund, {
        userId,
        tier: gate.tier,
      });
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: project.workspaceId,
        feature: "project-outline",
        model: gate.model,
        tier: gate.tier,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        status: "error",
        errorMessage: (err instanceof Error ? err.message : String(err)).slice(
          0,
          500,
        ),
        promptId: prompt.id,
        promptVersion: prompt.version,
      });
      throw new Error(friendlyErrorMessage(kind));
    }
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
  handler: async (ctx, { sectionId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const bundle = await ctx.runQuery(
      internal.academicProjectsInternal.getSectionForAi,
      { sectionId, userId },
    );
    if (bundle === null)
      throw new Error("Section not found or unauthorized");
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

    const gate = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: spec.length,
      intent: "expand",
    });

    const prompt = getPrompt("project.section.v1");
    const contextPreamble: string = await ctx.runQuery(
      internal.aiContext.buildPreambleForUser,
      {
        userId,
        workspaceId: project.workspaceId,
        includeResearch: true,
      },
    );
    const start = Date.now();
    try {
      const result = await generateTextWithFallback({
        system: contextPreamble + prompt.system,
        prompt: prompt.user(spec),
        model: gate.model,
        planKey: gate.planKey,
        maxTokens: Math.min(4000, (section.targetWordCount ?? 500) * 6),
      });
      const words = result.text.trim().split(/\s+/).length;
      await ctx.runMutation(internal.academicProjectsInternal.setSectionDraft, {
        sectionId,
        text: result.text,
      });
      const latencyMs = Date.now() - start;
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: project.workspaceId,
        feature: "project-section",
        model: result.model,
        tier: gate.tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
        status: "success",
        promptId: prompt.id,
        promptVersion: prompt.version,
        costMicroUsd: estimateCostMicroUsd(
          result.model,
          result.inputTokens,
          result.outputTokens,
        ),
      });
      return { words, model: result.model, latencyMs };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const kind = classifyProviderError(err);
      await ctx.runMutation(internal.ai.quota.refund, {
        userId,
        tier: gate.tier,
      });
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: project.workspaceId,
        feature: "project-section",
        model: gate.model,
        tier: gate.tier,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        status: "error",
        errorMessage: (err instanceof Error ? err.message : String(err)).slice(
          0,
          500,
        ),
        promptId: prompt.id,
        promptVersion: prompt.version,
      });
      throw new Error(friendlyErrorMessage(kind));
    }
  },
});

// ─── extractEvidence ────────────────────────────────────────────────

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
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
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
      throw new Error("Project, source, or section not accessible");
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

    const gate = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: spec.length,
      intent: "ask",
    });

    const prompt = getPrompt("project.evidence.v1");
    const contextPreamble: string = await ctx.runQuery(
      internal.aiContext.buildPreambleForUser,
      { userId, workspaceId: project.workspaceId },
    );
    const start = Date.now();
    try {
      const result = await generateTextWithFallback({
        system: contextPreamble + prompt.system,
        prompt: prompt.user(spec),
        model: gate.model,
        planKey: gate.planKey,
        maxTokens: 512,
      });
      const parsed = parseEvidenceJson(result.text);
      const latencyMs = Date.now() - start;
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: project.workspaceId,
        feature: "project-evidence",
        model: result.model,
        tier: gate.tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
        status: "success",
        promptId: prompt.id,
        promptVersion: prompt.version,
        costMicroUsd: estimateCostMicroUsd(
          result.model,
          result.inputTokens,
          result.outputTokens,
        ),
      });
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
      const evidenceId: import("../_generated/dataModel").Id<"claimEvidence"> =
        await ctx.runMutation(internal.academicProjectsInternal.saveEvidence, {
          projectId: args.projectId,
          sectionId: args.sectionId,
          sourceId: args.sourceId,
          claim: args.claim,
          role: parsed.role,
          quote: parsed.quote,
          notes: parsed.notes,
          aiConfidence: parsed.confidence,
        });
      return {
        evidenceId,
        role: parsed.role,
        quote: parsed.quote,
        confidence: parsed.confidence,
      };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const kind = classifyProviderError(err);
      await ctx.runMutation(internal.ai.quota.refund, {
        userId,
        tier: gate.tier,
      });
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: project.workspaceId,
        feature: "project-evidence",
        model: gate.model,
        tier: gate.tier,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        status: "error",
        errorMessage: (err instanceof Error ? err.message : String(err)).slice(
          0,
          500,
        ),
        promptId: prompt.id,
        promptVersion: prompt.version,
      });
      throw new Error(friendlyErrorMessage(kind));
    }
  },
});

// ─── generateReview ─────────────────────────────────────────────────

export const generateReview = action({
  args: { projectId: v.id("academicProjects") },
  returns: v.id("projectReviews"),
  handler: async (ctx, { projectId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const bundle = await ctx.runQuery(
      internal.academicProjectsInternal.getReviewBundle,
      { projectId, userId },
    );
    if (bundle === null) throw new Error("Project not found");
    const { project, sections, sourceCount } = bundle;

    const draftText = sections
      .filter((s) => (s.generatedText ?? "").trim().length > 0)
      .map(
        (s) => `## ${s.title}\n\n${s.generatedText ?? "(no draft yet)"}`,
      )
      .join("\n\n");
    if (draftText.length === 0) {
      throw new Error(
        "No section drafts to review yet. Draft at least one section first.",
      );
    }

    const spec = [
      buildProjectSpec(project),
      `\nSaved research sources: ${sourceCount}`,
      `\nDraft (concatenated section text):\n\n${draftText.slice(0, 12_000)}`,
    ].join("\n");

    const gate = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: spec.length,
      intent: "ask",
    });

    const prompt = getPrompt("project.review.v1");
    const contextPreamble: string = await ctx.runQuery(
      internal.aiContext.buildPreambleForUser,
      { userId, workspaceId: project.workspaceId },
    );
    const start = Date.now();
    try {
      const result = await generateTextWithFallback({
        system: contextPreamble + prompt.system,
        prompt: prompt.user(spec),
        model: gate.model,
        planKey: gate.planKey,
        maxTokens: 2000,
      });
      const parsed = parseReviewJson(result.text);
      const reviewId: import("../_generated/dataModel").Id<"projectReviews"> =
        await ctx.runMutation(internal.academicProjectsInternal.saveReview, {
          projectId,
          overallScore: parsed.overallScore,
          summary: parsed.summary,
          dimensions: parsed.dimensions,
        });
      const latencyMs = Date.now() - start;
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: project.workspaceId,
        feature: "project-review",
        model: result.model,
        tier: gate.tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
        status: "success",
        promptId: prompt.id,
        promptVersion: prompt.version,
        costMicroUsd: estimateCostMicroUsd(
          result.model,
          result.inputTokens,
          result.outputTokens,
        ),
      });
      return reviewId;
    } catch (err) {
      const latencyMs = Date.now() - start;
      const kind = classifyProviderError(err);
      await ctx.runMutation(internal.ai.quota.refund, {
        userId,
        tier: gate.tier,
      });
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: project.workspaceId,
        feature: "project-review",
        model: gate.model,
        tier: gate.tier,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        status: "error",
        errorMessage: (err instanceof Error ? err.message : String(err)).slice(
          0,
          500,
        ),
        promptId: prompt.id,
        promptVersion: prompt.version,
      });
      throw new Error(friendlyErrorMessage(kind));
    }
  },
});

