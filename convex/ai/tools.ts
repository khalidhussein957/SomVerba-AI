import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { documentBlocks } from "./context";

/**
 * Read-only tools the AI Assistant can call to answer from the user's
 * own data. Provider-neutral protocol: the model replies with ONLY
 * {"tool": name, "args": {...}}; the chat stream runs the tool and
 * feeds the result back (see ai/chatStream.ts). Everything is scoped
 * to the workspaces the user belongs to, and results are bounded.
 */

export const TOOLS_PROMPT = `You can look things up in the user's own SomVerba data with these read-only tools:
- search_documents {"query": string}: the user's documents whose title or text matches, with a snippet.
- search_sources {"query": string}: the user's saved research sources matching title, authors or content.
- list_claims {"document": string}: claims marked in the document whose title contains that text, with whether sources support them.

To use a tool, reply with ONLY a JSON object and nothing else, e.g. {"tool": "search_sources", "args": {"query": "sleep memory"}}. You'll get the result in the next message; then answer normally, naming the documents or sources you used. Use a tool only when the answer depends on the user's data. Never invent sources.`;

const MAX_WORKSPACES = 10;
const MAX_RESULTS = 5;
const SNIPPET = 160;
const RESULT_CHARS = 3000;

export type ToolCall = { tool: string; args: Record<string, unknown> };

/** A reply that is exactly one tool-call JSON object, else null. */
export function parseToolCall(text: string): ToolCall | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/, "")
    .trim();
  if (!cleaned.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(cleaned) as { tool?: unknown; args?: unknown };
    return typeof parsed.tool === "string"
      ? { tool: parsed.tool, args: (parsed.args ?? {}) as Record<string, unknown> }
      : null;
  } catch {
    return null;
  }
}

async function myWorkspaces(ctx: QueryCtx, userId: Id<"users">) {
  const rows = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_WORKSPACES);
  return rows.map((r) => r.workspaceId);
}

async function myDocuments(ctx: QueryCtx, userId: Id<"users">) {
  const docs: Doc<"documents">[] = [];
  for (const ws of await myWorkspaces(ctx, userId)) {
    docs.push(
      ...(await ctx.db
        .query("documents")
        .withIndex("by_workspace_and_updated", (q) => q.eq("workspaceId", ws))
        .order("desc")
        .take(50)),
    );
  }
  return docs;
}

/** Terms matched case-insensitively; best matches first, at least `minScore` terms each. */
export function rank<T>(items: T[], text: (t: T) => string, query: string, minScore = 1) {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  return items
    .map((item) => {
      const hay = text(item).toLowerCase();
      return { item, hay, score: terms.filter((t) => hay.includes(t)).length };
    })
    .filter((r) => r.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RESULTS)
    .map((r) => {
      const at = Math.max(0, terms.map((t) => r.hay.indexOf(t)).filter((i) => i >= 0)[0] - 60);
      return { item: r.item, snippet: text(r.item).slice(at, at + SNIPPET).replace(/\s+/g, " ") };
    });
}

export const run = internalQuery({
  args: { userId: v.id("users"), tool: v.string(), args: v.any() },
  returns: v.string(),
  handler: async (ctx, { userId, tool, args }): Promise<string> => {
    const a = args as Record<string, unknown>;
    const q = String(a.query ?? "");
    let out: string;
    if (tool === "search_documents") {
      const docs = await myDocuments(ctx, userId);
      const hits = rank(
        docs,
        (d) => `${d.title}\n${documentBlocks(d).map((b) => b.text).join("\n")}`,
        q,
      );
      out = hits.length
        ? hits.map((h) => `- "${h.item.title}": …${h.snippet}…`).join("\n")
        : "No matching documents.";
    } else if (tool === "search_sources") {
      const sources = [];
      for (const ws of await myWorkspaces(ctx, userId)) {
        sources.push(
          ...(await ctx.db
            .query("researchSources")
            .withIndex("by_workspace", (qq) => qq.eq("workspaceId", ws))
            .take(100)),
        );
      }
      const hits = rank(
        sources,
        (s) => `${s.title} ${s.authors?.join(", ") ?? ""} ${s.year ?? ""}\n${s.content}`,
        q,
      );
      out = hits.length
        ? hits
            .map((h) => `- "${h.item.title}"${h.item.year ? ` (${h.item.year})` : ""}: …${h.snippet}…`)
            .join("\n")
        : "No matching sources.";
    } else if (tool === "list_claims") {
      const name = String(a.document ?? "").toLowerCase();
      const doc = (await myDocuments(ctx, userId)).find((d) =>
        d.title.toLowerCase().includes(name),
      );
      if (!doc) {
        out = "No document with that title.";
      } else {
        const claims = await ctx.db
          .query("claims")
          .withIndex("by_document", (qq) => qq.eq("documentId", doc._id))
          .take(20);
        const lines = await Promise.all(
          claims.map(async (c) => {
            const ev = await ctx.db
              .query("claimEvidence")
              .withIndex("by_claim", (qq) => qq.eq("claimId", c._id))
              .take(10);
            const supporting = ev.filter((e) => e.role === "supporting");
            const titles = await Promise.all(
              supporting.map(async (e) => (await ctx.db.get(e.sourceId))?.title ?? "?"),
            );
            return `- "${c.text}": ${supporting.length ? `supported by ${titles.join("; ")}` : "UNSUPPORTED"}`;
          }),
        );
        out = lines.length
          ? `Claims in "${doc.title}":\n${lines.join("\n")}`
          : `No claims are marked in "${doc.title}".`;
      }
    } else {
      out = `Unknown tool "${tool}". Available: search_documents, search_sources, list_claims.`;
    }
    return out.slice(0, RESULT_CHARS);
  },
});
