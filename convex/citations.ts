import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  formatBibliographyEntry,
  formatInTextCitation,
  formatFootnote,
  type CitationStyle,
  type CitationRecord,
} from "./citationFormatters";
import { query } from "./_generated/server";
import { rank } from "./ai/tools";
import {
  requireWorkspaceRole,
  requireWorkspaceRoleFor,
  resolveEffectiveWorkspaceRole,
} from "./workspaces";

/**
 * Citation surface. Backed by researchSources rows (which already
 * hold authors / year / doi / journal / etc.). This module renders
 * them in APA / MLA / IEEE / Chicago and helps the editor with
 * insertion + auditing (missing citations, reference mismatches).
 *
 * The editor calls:
 *   - `renderAll(workspaceId, style)` → in-text + bibliography per source
 *   - `renderOne(sourceId, style)`    → single citation for insertion
 *   - `audit(documentId)`             → missing + mismatched citations
 */

const styleLit = v.union(
  v.literal("apa"),
  v.literal("mla"),
  v.literal("ieee"),
  v.literal("chicago"),
);

const renderedShape = v.object({
  sourceId: v.id("researchSources"),
  inText: v.string(),
  footnote: v.string(),
  bibliography: v.string(),
});

export const renderAll = query({
  args: {
    workspaceId: v.id("workspaces"),
    style: styleLit,
  },
  returns: v.array(renderedShape),
  handler: async (ctx, { workspaceId, style }) => {
    await requireWorkspaceRole(ctx, workspaceId, "viewer");
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(500);
    // Only render one row per DOI (a paper split across multiple
    // chunks would otherwise appear once per chunk in the bib).
    const canonical = dedupeByDoiOrTitle(sources);
    return canonical.map((s) => renderForRow(s, style));
  },
});

/**
 * Render every source used in a specific document, ordered by
 * first-appearance-in-the-doc. IEEE numbers the bibliography by
 * citation order (not workspace order), so this is what the client
 * needs to render an IEEE reference list correctly. For other
 * styles the ordering doesn't matter for the reference list itself,
 * but this shape is still handy: it filters out unused sources so
 * the bibliography only shows what's actually referenced.
 *
 * Returns rows in the order they first appear in the document. The
 * client can prefix indices 1..N for IEEE without further sorting.
 */
export const renderForDocument = query({
  args: {
    documentId: v.id("documents"),
    style: styleLit,
  },
  returns: v.array(renderedShape),
  handler: async (ctx, { documentId, style }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const doc = await ctx.db.get(documentId);
    if (doc === null) throw new ConvexError("Document not found");
    if (doc.workspaceId === undefined) {
      if (doc.userId !== userId) throw new ConvexError("Not authorized");
      // Legacy doc has no workspace scope; no citations possible.
      return [];
    }
    await requireWorkspaceRoleFor(ctx, doc.workspaceId, userId, "viewer");
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) =>
        q.eq("workspaceId", doc.workspaceId!),
      )
      .take(500);
    const canonical = dedupeByDoiOrTitle(sources);
    // Walk the document text once, recording the first-appearance
    // position of each source's citation key + natural marker.
    const text = extractPlainText(doc.contentJson);
    const ordering: { source: Doc<"researchSources">; position: number }[] = [];
    for (const s of canonical) {
      const position = findFirstCitationPosition(text, s);
      if (position !== null) ordering.push({ source: s, position });
    }
    ordering.sort((a, b) => a.position - b.position);
    return ordering.map((o) => renderForRow(o.source, style));
  },
});

export const renderOne = query({
  args: {
    sourceId: v.id("researchSources"),
    style: styleLit,
  },
  returns: v.union(v.null(), renderedShape),
  handler: async (ctx, { sourceId, style }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const source = await ctx.db.get(sourceId);
    if (source === null) return null;
    const effective = await resolveEffectiveWorkspaceRole(
      ctx,
      source.workspaceId,
      userId,
    );
    if (effective === null) return null;
    return renderForRow(source, style);
  },
});

// Too common in academic prose to say anything about a source.
const STOPWORDS = new Set(
  "that this these those with from have were which their there been than they them into also about more most such some other while where when what because between within however study studies research results show shows found".split(
    " ",
  ),
);

/**
 * Inline citation suggestions: the workspace sources whose title,
 * authors or abstract share the most words with `text` (the sentence
 * or selection the writer is on). Plain keyword ranking, no AI: it's
 * free, instant and can only return sources the user already saved.
 */
export const suggest = query({
  args: { documentId: v.id("documents"), text: v.string(), style: styleLit },
  returns: v.array(renderedShape.extend({ snippet: v.string() })),
  handler: async (ctx, { documentId, text, style }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const doc = await ctx.db.get(documentId);
    if (doc === null) throw new ConvexError("Document not found");
    if (doc.workspaceId === undefined) {
      if (doc.userId !== userId) throw new ConvexError("Not authorized");
      return [];
    }
    await requireWorkspaceRoleFor(ctx, doc.workspaceId, userId, "viewer");
    const terms = new Set(
      (text.slice(0, 2000).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(
        (w) => !STOPWORDS.has(w),
      ),
    );
    if (terms.size === 0) return [];
    const sources = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", doc.workspaceId!))
      .take(500);
    return rank(
      dedupeByDoiOrTitle(sources),
      (s) => `${s.title} ${s.authors?.join(", ") ?? ""}\n${s.content}`,
      [...terms].join(" "),
      // One shared word is noise; ask for two once the sentence has two.
      Math.min(2, terms.size),
    ).map(({ item, snippet }) => ({ ...renderForRow(item, style), snippet }));
  },
});

const auditShape = v.object({
  // In-text markers found in the doc that don't resolve to a
  // workspace research source. Format is intentionally flexible —
  // we look for [@key] or (Author, YYYY) style patterns.
  missing: v.array(v.string()),
  // researchSources rows in the workspace that aren't cited
  // anywhere in the document.
  unusedSources: v.array(
    v.object({
      _id: v.id("researchSources"),
      title: v.string(),
      authors: v.optional(v.array(v.string())),
      year: v.optional(v.number()),
    }),
  ),
});

/**
 * Scan a document for citation markers, compare against the
 * workspace's research sources, and return what's missing (cited
 * markers with no matching source) and what's unused (sources with
 * no in-text citation).
 *
 * We look for two flavours of markers:
 *   - `[@key]` or `[@key, p. 5]` — Pandoc-style keyed citations
 *   - `(Author, YYYY)` or `(Author et al., YYYY)` — natural-language
 *
 * A "match" for the natural-language flavour requires the source's
 * first author's family name + year to appear together.
 */
export const audit = query({
  args: { documentId: v.id("documents") },
  returns: auditShape,
  handler: async (ctx, { documentId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const doc = await ctx.db.get(documentId);
    if (doc === null) throw new ConvexError("Document not found");
    if (doc.workspaceId === undefined) {
      if (doc.userId !== userId) throw new ConvexError("Not authorized");
    } else {
      await requireWorkspaceRoleFor(ctx, doc.workspaceId, userId, "viewer");
    }
    const sources = doc.workspaceId
      ? await ctx.db
          .query("researchSources")
          .withIndex("by_workspace", (q) =>
            q.eq("workspaceId", doc.workspaceId!),
          )
          .take(500)
      : [];
    const text = extractPlainText(doc.contentJson);
    return auditText(text, dedupeByDoiOrTitle(sources));
  },
});

// ─── Rendering ──────────────────────────────────────────────────────

function renderForRow(source: Doc<"researchSources">, style: CitationStyle) {
  const record: CitationRecord = {
    title: source.title,
    authors: source.authors ?? [],
    year: source.year,
    journal: source.journal,
    publisher: source.publisher,
    doi: source.doi,
    url: source.url,
    volume: source.volume,
    issue: source.issue,
    pages: source.pages,
  };
  return {
    sourceId: source._id,
    inText: formatInTextCitation(record, style),
    footnote: formatFootnote(record, style),
    bibliography: formatBibliographyEntry(record, style),
  };
}

function dedupeByDoiOrTitle(
  sources: Doc<"researchSources">[],
): Doc<"researchSources">[] {
  // Chunks now live in fileChunks, so researchSources rows are
  // already canonical (one row per citable source). Deduping here
  // handles the edge case of the same paper saved twice from
  // different search providers without a shared DOI.
  const byKey = new Map<string, Doc<"researchSources">>();
  for (const s of sources) {
    const key = s.doi
      ? `doi:${s.doi.toLowerCase()}`
      : `title:${(s.title ?? "").toLowerCase()}`;
    if (!byKey.has(key)) byKey.set(key, s);
  }
  return [...byKey.values()];
}

// ─── Auditing ──────────────────────────────────────────────────────

/**
 * Pure helper — exported for testability. Given the doc text + a
 * list of sources, return the citation markers that don't resolve
 * and the sources that aren't cited.
 */
export function auditText(
  text: string,
  sources: Doc<"researchSources">[],
): { missing: string[]; unusedSources: { _id: Doc<"researchSources">["_id"]; title: string; authors?: string[]; year?: number }[] } {
  const keyed = findKeyedMarkers(text);
  const natural = findNaturalMarkers(text);
  const missing: string[] = [];
  const usedSourceIds = new Set<string>();

  for (const key of keyed) {
    const match = sources.find(
      (s) => citationKey(s).toLowerCase() === key.toLowerCase(),
    );
    if (!match) missing.push(`@${key}`);
    else usedSourceIds.add(match._id);
  }
  for (const { author, year } of natural) {
    // Case-insensitive surname match. Case is preserved in the doc
    // itself; the audit just doesn't punish lowercase citations.
    const wanted = author.toLowerCase();
    const match = sources.find((s) => {
      const surname = firstAuthorSurname(s.authors ?? []);
      if (!surname) return false;
      return surname.toLowerCase() === wanted && s.year === year;
    });
    if (!match) missing.push(`(${author}, ${year})`);
    else usedSourceIds.add(match._id);
  }
  const unusedSources = sources
    .filter((s) => !usedSourceIds.has(s._id))
    .map((s) => ({
      _id: s._id,
      title: s.title,
      authors: s.authors,
      year: s.year,
    }));
  return { missing: dedupe(missing), unusedSources };
}

function dedupe<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

function findKeyedMarkers(text: string): string[] {
  // Match [@key] and [@key, p. 5] — Pandoc-style. Key is
  // word-characters and hyphens.
  const out: string[] = [];
  const re = /\[@([A-Za-z0-9_-]+)(?:,[^\]]*)?\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[1]);
  return out;
}

function findNaturalMarkers(
  text: string,
): { author: string; year: number }[] {
  // (Author, 2024) or (Author et al., 2024) or (Author & Coauthor,
  // 2024). Case-insensitive on the surname since real prose is
  // typically capitalized but not guaranteed.
  const out: { author: string; year: number }[] = [];
  const re =
    /\(([A-Za-z][A-Za-z-]+)(?:\s+et\s+al\.|\s+(?:and|&)\s+[A-Za-z][A-Za-z-]+)?,\s*(\d{4})\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push({ author: m[1], year: Number(m[2]) });
  }
  return out;
}

function firstAuthorSurname(authors: string[]): string | null {
  if (authors.length === 0) return null;
  const parts = authors[0].trim().split(/\s+/);
  return parts[parts.length - 1] ?? null;
}

/**
 * Deterministic key for [@key] matching. Uses first-author surname
 * + year when both are known, falls back to a slug of the title.
 */
function citationKey(source: Doc<"researchSources">): string {
  const surname = firstAuthorSurname(source.authors ?? []);
  if (surname && source.year) return `${surname}${source.year}`.toLowerCase();
  return source.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * Return the first character position in `text` where a citation of
 * `source` appears — either as a keyed marker (`[@key]`) or a
 * natural (Author, YYYY) marker — or null if the source isn't
 * cited. Used by renderForDocument to order sources for IEEE.
 */
function findFirstCitationPosition(
  text: string,
  source: Doc<"researchSources">,
): number | null {
  const key = citationKey(source).toLowerCase();
  // Keyed: [@key] anywhere in the doc.
  const keyedRe = new RegExp(
    `\\[@${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
    "i",
  );
  const keyedMatch = text.match(keyedRe);
  const keyedPos = keyedMatch?.index ?? Number.POSITIVE_INFINITY;

  // Natural: (Family, YYYY) or (Family et al., YYYY).
  const surname = firstAuthorSurname(source.authors ?? []);
  let naturalPos = Number.POSITIVE_INFINITY;
  if (surname && source.year !== undefined) {
    const naturalRe = new RegExp(
      `\\(${surname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s+et\\s+al\\.|\\s+(?:and|&)\\s+[A-Za-z][A-Za-z-]+)?,\\s*${source.year}\\)`,
      "i",
    );
    const nm = text.match(naturalRe);
    if (nm?.index !== undefined) naturalPos = nm.index;
  }
  const earliest = Math.min(keyedPos, naturalPos);
  return earliest === Number.POSITIVE_INFINITY ? null : earliest;
}

function extractPlainText(contentJson: string): string {
  try {
    const parsed = JSON.parse(contentJson) as unknown;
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
