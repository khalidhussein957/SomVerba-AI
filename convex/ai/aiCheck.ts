"use node";

import { ConvexError, v } from "convex/values";
import { action } from "../_generated/server";
import { squash } from "./context";
import { resolveAiUser, startAiRun } from "./pipeline";
import { getPrompt } from "./prompts";
import { parseAiCheck } from "./projectActionsParse";
import { generateAndFinish } from "./providers";

/**
 * "AI check": flag passages in `text` (the selection, or the start of
 * the document) that show patterns common in AI-generated writing,
 * each with a short reason. Hints only, never a verdict or score.
 * Passages that don't appear verbatim in the text are dropped.
 */
export const checkPassages = action({
  args: { documentId: v.id("documents"), text: v.string() },
  returns: v.array(v.object({ text: v.string(), reason: v.string() })),
  handler: async (
    ctx,
    { documentId, text },
  ): Promise<{ text: string; reason: string }[]> => {
    const userId = await resolveAiUser(ctx, undefined);
    if (text.trim().length === 0) throw new ConvexError("The document is empty.");
    const prompt = getPrompt("writing.aiPatterns.v1");
    const run = await startAiRun(ctx, {
      userId,
      feature: "ai-check",
      intent: "ask",
      textLength: text.length,
      documentId,
      prompt,
      // The text is the input; the context build only authorizes the doc.
      context: { documentContextChars: 0 },
    });
    const haystack = squash(text);
    const { value } = await generateAndFinish(
      run,
      { system: prompt.system, prompt: prompt.user(text), maxTokens: 1500 },
      async (raw) =>
        parseAiCheck(raw)
          .map((p) => ({ text: squash(p.text), reason: squash(p.reason).slice(0, 200) }))
          .filter((p) => p.text.length > 0 && haystack.includes(p.text))
          .filter((p, i, all) => all.findIndex((q) => q.text === p.text) === i)
          .slice(0, 8),
    );
    return value;
  },
});
