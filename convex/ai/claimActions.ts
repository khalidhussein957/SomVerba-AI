"use node";

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { resolveAiUser, startAiRun } from "./pipeline";
import { getPrompt } from "./prompts";
import { parseClaimEvidenceJson } from "./projectActionsParse";
import { generateAndFinish } from "./providers";

/**
 * "Find evidence" for a claim: one AI request judges the claim against
 * the workspace's newest research sources (claim.evidence.v1) and
 * replaces the claim's evidence with the verdicts. Unrelated sources
 * are dropped; the rest drive the Supported / Unsupported badge.
 */
export const findEvidence = action({
  args: { claimId: v.id("claims") },
  returns: v.object({ supporting: v.number(), conflicting: v.number() }),
  handler: async (
    ctx,
    { claimId },
  ): Promise<{ supporting: number; conflicting: number }> => {
    const userId = await resolveAiUser(ctx, undefined);
    const { text, workspaceId, sources } = await ctx.runQuery(
      internal.claims.getForEvidence,
      { claimId },
    );
    if (sources.length === 0) {
      throw new ConvexError(
        "Add research sources to this workspace first, then find evidence.",
      );
    }
    const spec = [
      `Claim:\n"${text}"`,
      ...sources.map((s, i) => `Source ${i + 1}:\n${s.label}`),
    ].join("\n\n");

    const prompt = getPrompt("claim.evidence.v1");
    const run = await startAiRun(ctx, {
      userId,
      feature: "claim-evidence",
      intent: "ask",
      textLength: spec.length,
      workspaceId,
      prompt,
      // The sources are the context; no preamble needed.
      context: false,
    });
    const { value } = await generateAndFinish(
      run,
      { system: prompt.system, prompt: prompt.user(spec), maxTokens: 2000 },
      async (raw) => {
        const rows = parseClaimEvidenceJson(raw).flatMap(
          ({ source, role, quote, notes, confidence }) => {
            const s = sources[source - 1];
            return s && role !== "unrelated"
              ? [{ sourceId: s._id, role, quote, notes, aiConfidence: confidence }]
              : [];
          },
        );
        await ctx.runMutation(internal.claims.saveEvidence, { claimId, rows });
        return {
          supporting: rows.filter((r) => r.role === "supporting").length,
          conflicting: rows.filter((r) => r.role === "conflicting").length,
        };
      },
    );
    return value;
  },
});
