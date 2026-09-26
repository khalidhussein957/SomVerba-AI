"use node";

import { ConvexError, v } from "convex/values";
import { action } from "../_generated/server";
import { resolveAiUser, startAiRun } from "./pipeline";
import { getPrompt } from "./prompts";
import { generateTextWithFallback } from "./providers";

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
    const userId = await resolveAiUser(ctx, args.extensionToken);
    if (args.text.trim().length === 0) {
      throw new ConvexError("Text is empty");
    }

    // Grammar is charged as "fix" (the cheapest intent). The preamble
    // brings in tone/level preferences; extension callers have none.
    const run = await startAiRun(ctx, {
      userId,
      feature: "grammar",
      intent: "fix",
      textLength: args.text.length,
      documentId: args.documentId,
      workspaceId: args.workspaceId,
      prompt: PROMPT,
      context: args.extensionToken === undefined && {},
    });

    let result;
    try {
      result = await generateTextWithFallback({
        system: run.preamble + PROMPT.system,
        prompt: PROMPT.user(args.text),
        model: run.model,
        planKey: run.planKey,
        maxTokens: 1024,
      });
    } catch (err) {
      throw await run.fail(err);
    }
    const latencyMs = await run.succeed(result, result.attempts);
    return {
      // Malformed JSON degrades to no issues rather than an error.
      issues: safeParseIssues(result.text),
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      tier: run.tier,
      planKey: run.planKey,
      latencyMs,
    };
  },
});
