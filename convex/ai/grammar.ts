"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action } from "../_generated/server";
import { generateText } from "./providers";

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

const SYSTEM = `You are a careful copy editor. Given a passage, return a JSON object with an "issues" array. Each issue has:
  - original: the exact text substring that has a problem (must appear verbatim in the input)
  - suggestion: the corrected replacement
  - explanation: one short sentence explaining the fix
  - category: one of "grammar" | "spelling" | "clarity" | "style" | "other"

Rules:
- Return ONLY valid JSON, no preamble, no code fences.
- If the text has no issues, return {"issues": []}.
- Keep suggestions minimal — do not paraphrase or rewrite unrelated parts.
- Do not fabricate issues; only include real ones.
- Each "original" must exist byte-for-byte in the input text.`;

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
      const result = await generateText({
        system: SYSTEM,
        prompt: `Passage to check:\n\n${args.text}`,
        model: gate.model,
        maxTokens: 2048,
      });
      const latencyMs = Date.now() - start;
      const issues = safeParseIssues(result.text);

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
      const message = err instanceof Error ? err.message : String(err);
      await ctx.runMutation(internal.ai.quota.refund, {
        userId,
        tier: gate.tier,
      });
      await ctx.runMutation(internal.ai.log.logRequest, {
        userId,
        feature: "grammar",
        model: gate.model,
        tier: gate.tier,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        status: "error",
        errorMessage: message.slice(0, 500),
      });
      throw err;
    }
  },
});
