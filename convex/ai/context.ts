import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Server-side context injection for AI actions.
 *
 * Every rewrite / grammar / chat call funnels through this module to
 * assemble a preamble that layers the user's writing profile, the
 * workspace's system prompt, the current document's surrounding text,
 * and any relevant research sources on top of the base prompt.
 *
 * The preamble is prepended to the base SYSTEM message rather than the
 * user message so the model treats it as instructions, not content to
 * paraphrase.
 *
 * Everything is bounded — writing profiles cap at ~2k chars, workspace
 * prompts at 2k, doc context at 2k, research sources trimmed to 500
 * chars each with a cap of 3 sources — so no runaway configuration
 * can blow past the provider's context window.
 */

export type ContextOptions = {
  documentId?: Id<"documents">;
  workspaceId?: Id<"workspaces">;
  includeResearch?: boolean;
  // Bytes of surrounding doc text to include around the selection.
  // Defaults to 2000. Pass 0 to disable document context entirely.
  documentContextChars?: number;
};

const DEFAULT_DOC_CONTEXT_CHARS = 2000;
const MAX_RESEARCH_SOURCES = 3;
const RESEARCH_SNIPPET_CHARS = 500;
// Hard ceiling on the assembled preamble. If we blow past this on a
// full-featured setup (rich profile + long workspace prompt + long
// doc + several research sources), we truncate the tail rather than
// let the request bust the model's context window. Chosen to leave
// plenty of headroom for the base system prompt + user message on
// even small (8k-context) fallback models.
const PREAMBLE_HARD_CAP_CHARS = 5000;

export async function buildContextPreamble(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  opts: ContextOptions,
): Promise<string> {
  const parts: string[] = [];

  // 1. Writing profile (per-user personalisation).
  const profile = await ctx.db
    .query("writingProfiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (profile !== null) {
    const bits: string[] = [];
    if (profile.role) bits.push(`Role: ${profile.role}.`);
    if (profile.academicLevel) {
      bits.push(`Academic level: ${prettyLevel(profile.academicLevel)}.`);
    }
    if (profile.defaultTone) bits.push(`Preferred tone: ${profile.defaultTone}.`);
    if (profile.documentType) {
      bits.push(`Document type: ${profile.documentType}.`);
    }
    if (profile.customInstructions) {
      // Trim aggressively to keep the preamble bounded.
      const trimmed =
        profile.customInstructions.length > 800
          ? `${profile.customInstructions.slice(0, 800)}…`
          : profile.customInstructions;
      bits.push(`User-provided guidance: ${trimmed}`);
    }
    if (bits.length > 0) {
      parts.push(`About the writer:\n${bits.join(" ")}`);
    }
  }

  // 2. Organization + workspace-level system prompts. Org prompt
  //    stacks BEFORE the workspace prompt so a university's honor
  //    code / house style takes priority over per-workspace tweaks
  //    (workspace admins can add on top but can't fully override
  //    the institution). Both capped at 2000 chars server-side.
  let workspaceId = opts.workspaceId;
  if (workspaceId === undefined && opts.documentId !== undefined) {
    const doc = await ctx.db.get(opts.documentId);
    workspaceId = doc?.workspaceId;
  }
  if (workspaceId !== undefined) {
    const ws = await ctx.db.get(workspaceId);
    if (ws?.organizationId !== undefined) {
      const org = await ctx.db.get(ws.organizationId);
      if (org?.systemPrompt) {
        parts.push(`Organization instructions:\n${org.systemPrompt}`);
      }
    }
    if (ws?.systemPrompt) {
      parts.push(`Workspace instructions:\n${ws.systemPrompt}`);
    }
  }

  // 3. Document context (surrounding text so the AI can match voice).
  if (opts.documentId !== undefined) {
    const chars = opts.documentContextChars ?? DEFAULT_DOC_CONTEXT_CHARS;
    if (chars > 0) {
      const doc = await ctx.db.get(opts.documentId);
      if (doc !== null) {
        const text = extractPlainText(doc);
        if (text.length > 0) {
          const clipped =
            text.length > chars ? `${text.slice(0, chars)}…` : text;
          parts.push(
            `Current document (title: ${doc.title || "Untitled"}). ` +
              `Match its voice + style:\n${clipped}`,
          );
        }
      }
    }
  }

  // 4. Research sources — the citation-ready metadata rows. When a
  //    source came from a file upload, its `content` field is only a
  //    500-char preview; the bulk extracted text lives in fileChunks
  //    (see step 5 below).
  if (opts.includeResearch && workspaceId !== undefined) {
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId!))
      .take(MAX_RESEARCH_SOURCES);
    if (sources.length > 0) {
      const snippets = sources
        .map((s) => {
          const clip =
            s.content.length > RESEARCH_SNIPPET_CHARS
              ? `${s.content.slice(0, RESEARCH_SNIPPET_CHARS)}…`
              : s.content;
          const meta = [
            s.authors?.slice(0, 3).join(", "),
            s.year !== undefined ? String(s.year) : undefined,
          ]
            .filter(Boolean)
            .join(" · ");
          return `— ${s.title}${meta ? ` (${meta})` : ""}${
            s.url ? ` [${s.url}]` : ""
          }:\n${clip}`;
        })
        .join("\n\n");
      parts.push(
        `Relevant research sources the user has saved (cite only if the base prompt asks you to):\n${snippets}`,
      );
    }

    // 5. File chunks — bulk extracted text from user uploads. Pull
    //    the first chunk of the newest files so the model gets real
    //    document content, not just an abstract. Bounded so a
    //    research-heavy workspace can't blow past the preamble cap.
    const chunks = await ctx.db
      .query("fileChunks")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId!))
      .take(MAX_RESEARCH_SOURCES);
    if (chunks.length > 0) {
      const excerpts = chunks
        .map(
          (c) =>
            `— chunk ${c.chunkIndex + 1}:\n${
              c.content.length > RESEARCH_SNIPPET_CHARS
                ? `${c.content.slice(0, RESEARCH_SNIPPET_CHARS)}…`
                : c.content
            }`,
        )
        .join("\n\n");
      parts.push(`Excerpts from user-uploaded files:\n${excerpts}`);
    }
  }

  if (parts.length === 0) return "";
  const body = parts.join("\n\n");
  // Truncate at the hard cap so a runaway configuration can't push
  // the prompt over the model's context window. We clip the middle
  // of the body (the writing profile up front is always small and
  // useful; the research snippets at the tail matter most for the
  // model, so keep both ends and drop the middle if we overflow).
  const clipped =
    body.length > PREAMBLE_HARD_CAP_CHARS
      ? `${body.slice(0, PREAMBLE_HARD_CAP_CHARS / 2)}\n[…preamble truncated…]\n${body.slice(-PREAMBLE_HARD_CAP_CHARS / 2)}`
      : body;
  return `--- Context (do not include this in the output) ---\n${clipped}\n--- End context ---\n\n`;
}

function prettyLevel(
  level:
    | "high-school"
    | "undergrad"
    | "masters"
    | "phd"
    | "professional",
): string {
  switch (level) {
    case "high-school":
      return "high school";
    case "undergrad":
      return "undergraduate";
    case "masters":
      return "master's";
    case "phd":
      return "PhD";
    case "professional":
      return "professional";
  }
}

/**
 * Extract plain text from a Tiptap ProseMirror JSON document. Mirrors
 * the client-side `extractPlainText` in document-editor.tsx; kept here
 * so the context builder doesn't have to reach across the runtime
 * boundary.
 */
function extractPlainText(doc: Doc<"documents">): string {
  try {
    const parsed = JSON.parse(doc.contentJson) as unknown;
    return walkNode(parsed).trim();
  } catch {
    return "";
  }
}

function walkNode(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === "text" && typeof n.text === "string") return n.text;
  if (!Array.isArray(n.content)) return "";
  const parts = n.content.map((c) => walkNode(c));
  const isBlock =
    n.type === "doc" ||
    n.type === "paragraph" ||
    n.type === "heading" ||
    n.type === "blockquote" ||
    n.type === "bulletList" ||
    n.type === "orderedList" ||
    n.type === "listItem" ||
    n.type === "codeBlock";
  return parts.join(isBlock ? "\n\n" : "");
}
