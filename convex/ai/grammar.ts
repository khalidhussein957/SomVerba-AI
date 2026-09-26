"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action } from "../_generated/server";
import { estimateCostMicroUsd } from "./pricing";
import { getPrompt } from "./prompts";
import {
  classifyProviderError,
  friendlyErrorMessage,
} from "./providerErrors";
import {
  generateTextWithFallback,
  type FallbackAttempt,
} from "./providers";

/**
 * Grammar & clarity checker. Same auth surface as ai/rewrite.run.
 *
 * Returns an array of structured issues so the client (Tiptap editor or
 * extension popup) can highlight each one and offer inline replacement.
 * If the LLM returns malformed JSON we degrade gracefully to an empty
 * array — the caller still gets a usable response.
 */

const issueSchema = v.object({
  original: v.string(),
  suggestion: v.string(),
  explanation: v.string(),
  category: v.union(
    v.literal("grammar"),
    v.literal("spelling"),
    v.literal("clarity"),
    v.literal("style"),
    v.literal("other"),
  ),
});

// Prompt template lives in convex/ai/prompts.ts under `grammar.check.v1`
// so we can bump versions without editing this file and log which
// version produced each request.
const PROMPT = getPrompt("grammar.check.v1");

function safeParseIssues(raw: string): Array<{
  original: string;
  suggestion: string;
  explanation: string;
  category: "grammar" | "spelling" | "clarity" | "style" | "other";
}> {
  // Strip code fences if the model added them anyway.
  const cleaned = raw
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  try {
    const parsed = JSON.parse(cleaned) as { issues?: unknown };
    if (!parsed || !Array.isArray(parsed.issues)) return [];
    const validCategories = new Set([
      "grammar",
      "spelling",
      "clarity",
      "style",
      "other",
    ]);
    return parsed.issues
      .filter(
        (i): i is Record<string, unknown> => typeof i === "object" && i !== null,
      )
      .map((i) => ({
        original: String(i.original ?? ""),
        suggestion: String(i.suggestion ?? ""),
        explanation: String(i.explanation ?? ""),
        category: (validCategories.has(String(i.category))
          ? (i.category as string)
          : "other") as
          | "grammar"
          | "spelling"
          | "clarity"
          | "style"
          | "other",
      }))
      .filter((i) => i.original.length > 0 && i.suggestion.length > 0);
  } catch {
    return [];
  }
}

export const check = action({
  args: {
    text: v.string(),
    extensionToken: v.optional(v.string()),
    // Optional document + workspace anchors so the grammar pass can
    // consider the writer's profile + workspace instructions when
    // scoring "clarity" / "style" suggestions.
    documentId: v.optional(v.id("documents")),
    workspaceId: v.optional(v.id("workspaces")),
  },
  returns: v.object({
    issues: v.array(issueSchema),
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    tier: v.union(v.literal("small"), v.literal("large")),
    planKey: v.string(),
    latencyMs: v.number(),
  }),
  handler: async (ctx, args) => {
    let userId: Id<"users"> | null = null;
    if (args.extensionToken) {
      userId = await ctx.runQuery(internal.extension.getUserIdByToken, {
        token: args.extensionToken,
        now: Date.now(),
      });
    } else {
      userId = await getAuthUserId(ctx);
    }
    if (userId === null) throw new Error("Not authenticated");

    if (args.text.trim().length === 0) {
      throw new Error("Text is empty");
    }

    // Grammar picks up per-user tone/level preferences via the same
    // preamble the rewrite path uses. Skipped for extension callers
    // since they have no doc/workspace anchor. Runs before the quota
    // reservation so an access failure doesn't burn a slot.
    let contextPreamble = "";
    if (args.extensionToken === undefined) {
      contextPreamble = await ctx.runQuery(
        internal.aiContext.buildPreambleForUser,
        {
          userId,
          documentId: args.documentId,
          workspaceId: args.workspaceId,
        },
      );
    }

    // Grammar checks count as "fix" against the user's plan (already the
    // cheapest supported intent). Reuses the same tier + quota logic.
    const gate: {
      model: string;
      tier: "small" | "large";
      planKey: string;
    } = await ctx.runMutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: args.text.length,
      intent: "fix",
    });

    const start = Date.now();
    // Set once the provider returned; later failures (log writes)
    // must not refund the slot.
    let completed = false;
    try {
      const result = await generateTextWithFallback({
        system: contextPreamble + PROMPT.system,
        prompt: PROMPT.user(args.text),
        model: gate.model,
        planKey: gate.planKey,
        maxTokens: 1024,
      });
      completed = true;
      const latencyMs = Date.now() - start;
      const issues = safeParseIssues(result.text);

      // If we fell back, log the failed primaries so admin sees the
      // upstream error (e.g. OpenRouter 402) in /admin/ai-usage.
      for (const attempt of result.attempts) {
        await ctx.runMutation(internal.ai.log.logRequest, {
          userId,
          workspaceId: args.workspaceId, documentId: args.documentId,
          feature: "grammar",
          model: attempt.model,
          tier: gate.tier,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: 0,
          status: "error",
          errorMessage: `${attempt.kind}: ${attempt.message}`.slice(0, 500),
          promptId: PROMPT.id,
          promptVersion: PROMPT.version,
        });
      }

      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        workspaceId: args.workspaceId, documentId: args.documentId,
        feature: "grammar",
        model: result.model,
        tier: gate.tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
        status: "success",
        promptId: PROMPT.id,
        promptVersion: PROMPT.version,
        costMicroUsd: estimateCostMicroUsd(
          result.model,
          result.inputTokens,
          result.outputTokens,
        ),
      });

      return {
        issues,
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        tier: gate.tier,
        planKey: gate.planKey,
        latencyMs,
      };
    } catch (err) {
      if (completed) throw err;
      const latencyMs = Date.now() - start;
      const attempts =
        (err as { attempts?: FallbackAttempt[] }).attempts ?? [];
      const primaryKind = classifyProviderError(err);
      await ctx.runMutation(internal.ai.quota.refund, {
        userId,
        tier: gate.tier,
      });
      if (attempts.length > 0) {
        for (const attempt of attempts) {
          await ctx.runMutation(internal.ai.log.logRequest, {
            userId,
            workspaceId: args.workspaceId, documentId: args.documentId,
            feature: "grammar",
            model: attempt.model,
            tier: gate.tier,
            inputTokens: 0,
            outputTokens: 0,
            latencyMs: 0,
            status: "error",
            errorMessage: `${attempt.kind}: ${attempt.message}`.slice(0, 500),
          });
        }
      } else {
        const raw = err instanceof Error ? err.message : String(err);
        await ctx.runMutation(internal.ai.log.logRequest, {
          userId,
          workspaceId: args.workspaceId, documentId: args.documentId,
          feature: "grammar",
          model: gate.model,
          tier: gate.tier,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs,
          status: "error",
          errorMessage: raw.slice(0, 500),
          promptId: PROMPT.id,
          promptVersion: PROMPT.version,
        });
      }
      // Always throw a friendly, sanitized message. Raw provider errors
      // (credit balances, key hints, model names) never reach the user.
      throw new Error(friendlyErrorMessage(primaryKind));
    }
  },
});
