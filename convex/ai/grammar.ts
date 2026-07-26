"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action } from "../_generated/server";
import {
  classifyProviderError,
  friendlyErrorMessage,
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

const SYSTEM = `You are a real-time writing assistant. Given a passage, return a JSON object with an "issues" array covering BOTH errors and improvements. Each issue has:
  - original: the exact text substring to change (must appear verbatim in the input)
  - suggestion: the improved replacement
  - explanation: one short sentence explaining the change
  - category: one of "grammar" | "spelling" | "clarity" | "style" | "other"

Cover all of these categories in a single pass:
- grammar: subject-verb agreement, tense, article use, pronoun mismatches
- spelling: misspelled words, typos
- clarity: awkward or unclear phrasing that a reader would stumble on
- style: wordy, weak, or passive constructions that can be tightened or strengthened
- other: anything else worth improving

Rules:
- Return ONLY valid JSON, no preamble, no code fences.
- If the text has no issues, return {"issues": []}.
- Keep each suggestion focused on the smallest span that needs to change.
- Do not fabricate issues; only include real ones.
- Each "original" must exist byte-for-byte in the input text (case-sensitive).
- Order issues by their position in the passage (earliest first).
- Limit to at most 20 issues per pass to keep responses fast.`;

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
    try {
      const result = await generateTextWithFallback({
        system: SYSTEM,
        prompt: `Passage to check:\n\n${args.text}`,
        model: gate.model,
        maxTokens: 1024,
      });
      const latencyMs = Date.now() - start;
      const issues = safeParseIssues(result.text);

      // If we fell back, log the failed primaries so admin sees the
      // upstream error (e.g. OpenRouter 402) in /admin/ai-usage.
      for (const attempt of result.attempts) {
        await ctx.runMutation(internal.ai.log.logRequest, {
          userId,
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

      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        feature: "grammar",
        model: result.model,
        tier: gate.tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs,
        status: "success",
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
          feature: "grammar",
          model: gate.model,
          tier: gate.tier,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs,
          status: "error",
          errorMessage: raw.slice(0, 500),
        });
      }
      // Always throw a friendly, sanitized message. Raw provider errors
      // (credit balances, key hints, model names) never reach the user.
      throw new Error(friendlyErrorMessage(primaryKind));
    }
  },
});
