import {formatBibliographyEntry,formatInTextCitation,formatFootnote,type CitationStyle,type CitationRecord} from './citation-formatters';
import {sourceKey} from './research-metadata';
export type CitationSource={_id:string;title:string;authors?:string[];year?:number;doi?:string;url?:string;journal?:string;publisher?:string;volume?:string;issue?:string;pages?:string;origin?:string;externalId?:string;content?:string};
export function renderForRow(source: CitationSource, style: CitationStyle) {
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

export function dedupeByIdentifier(
  sources: CitationSource[],
): CitationSource[] {
  // Only shared stable identifiers justify collapsing references.
  // Same-title editions and unidentified sources remain independently citable.
  const byKey = new Map<string, CitationSource>();
  for (const s of sources) {
    const key = sourceKey(s.origin, s.externalId, s.doi) ?? `source:${s._id}`;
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
  sources: CitationSource[],
): { missing: string[]; unusedSources: { _id: CitationSource["_id"]; title: string; authors?: string[]; year?: number }[] } {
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
function citationKey(source: CitationSource): string {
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
export function findFirstCitationPosition(
  text: string,
  source: CitationSource,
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

export function extractPlainText(contentJson: string): string {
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
