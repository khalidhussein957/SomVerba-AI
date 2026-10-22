"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { researchMetadataFields, normalizeDoi, validDoi, sourceKey, safeWebUrl,
  mergeProvenance, type Provenance, type OpenAccess } from "../researchMetadata";

/**
 * External research providers. Each returns a normalized shape so the
 * client can present them side-by-side and the "save to workspace"
 * flow doesn't care which upstream produced the record.
 *
 * Providers (all keyless or free-tier):
 *   - Crossref            (https://api.crossref.org)
 *   - OpenAlex            (https://api.openalex.org)
 *   - arXiv               (http://export.arxiv.org/api/query)
 *   - Semantic Scholar    (https://api.semanticscholar.org)
 *
 * The `search` action fans out across providers concurrently, merges,
 * dedupes by stable DOI/provider identifiers, and returns a ranked list. DOI
 * lookup combines Crossref metadata with OpenAlex availability.
 */

export type Provider =
  | "crossref"
  | "openalex"
  | "arxiv"
  | "semantic-scholar";

const normalizedShape = v.object({
  ...researchMetadataFields,
  provider: v.union(
    v.literal("crossref"),
    v.literal("openalex"),
    v.literal("arxiv"),
    v.literal("semantic-scholar"),
  ),
  externalId: v.string(),
  title: v.string(),
  authors: v.array(v.string()),
  year: v.optional(v.number()),
  doi: v.optional(v.string()),
  url: v.optional(v.string()),
  abstract: v.optional(v.string()),
  journal: v.optional(v.string()),
  citationCount: v.optional(v.number()),
  relevance: v.number(),
});

/**
 * Multi-provider search. Fans out concurrently, times each provider
 * out after 8s so a slow one doesn't stall the others, dedupes by
 * stable DOI/provider identifiers, and sorts by combined relevance signal
 * (upstream citation count + a small "closest title" boost).
 *
 * Smart routing: if the query is a well-formed DOI, we skip the
 * four-provider search and resolve it through Crossref and OpenAlex.
 */
export const search = action({
  args: {
    query: v.string(),
    providers: v.optional(
      v.array(
        v.union(
          v.literal("crossref"),
          v.literal("openalex"),
          v.literal("arxiv"),
          v.literal("semantic-scholar"),
        ),
      ),
    ),
    yearFrom: v.optional(v.number()),
    yearTo: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.array(normalizedShape),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    // Rate-gate per user so an abusive client can't burn our
    // polite-usage quotas with Crossref/OpenAlex/etc.
    await ctx.runMutation(internal.ai.log.checkResearchLimit, { userId });
    const query = args.query.trim();
    if (query.length === 0) return [];
    if (query.length > 300) {
      throw new ConvexError("Query too long (300 char cap)");
    }

    // DOI shortcut: skip the fan-out for DOI-looking queries.
    const maybeDoi = normalizeDoi(query);
    if (isValidDoi(maybeDoi)) {
      const single = await resolveDoi(maybeDoi);
      return single ? [single] : [];
    }

    const providers = args.providers ?? [
      "crossref",
      "openalex",
      "arxiv",
      "semantic-scholar",
    ];
    const limit = clamp(args.limit ?? 20, 1, 50);
    const yearFrom = args.yearFrom;
    const yearTo = args.yearTo;

    const results = await Promise.allSettled(
      providers.map((p) => withTimeout(runProvider(p, query, limit), 8000)),
    );
    const flat = results.flatMap((r) =>
      r.status === "fulfilled" ? r.value : [],
    );
    const filtered = flat.filter((r) => {
      if (yearFrom && (!r.year || r.year < yearFrom)) return false;
      if (yearTo && (!r.year || r.year > yearTo)) return false;
      return true;
    });
    const deduped = dedupe(filtered);
    deduped.sort((a, b) => b.relevance - a.relevance);
    return deduped.slice(0, limit);
  },
});

async function doiToNormalizedViaCrossref(
  doi: string,
): Promise<Normalized | null> {
  try {
    const r = await fetchWithTimeout(
      `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
      5000,
    );
    if (!r.ok) return null;
    const json = (await r.json()) as { message?: unknown };
    if (!json.message) return null;
    return normalizeCrossref(json.message);
  } catch {
    return null;
  }
}

/**
 * DOI resolution: combine Crossref and OpenAlex observations. Returns
 * null when the DOI isn't found so the client can show a "no match"
 * state without a thrown error.
 */
export const lookupDoi = action({
  args: { doi: v.string() },
  returns: v.union(v.null(), normalizedShape),
  handler: async (ctx, { doi }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    // Same per-user research bucket as `search`.
    await ctx.runMutation(internal.ai.log.checkResearchLimit, { userId });
    const cleaned = normalizeDoi(doi);
    if (!isValidDoi(cleaned)) throw new ConvexError("Invalid DOI format");
    return await resolveDoi(cleaned);
  },
});

// Resolve both so Crossref bibliographic data can retain OpenAlex access links.
async function resolveDoi(doi: string): Promise<Normalized | null> {
  const [crossref, openalex] = await Promise.all([
    doiToNormalizedViaCrossref(doi),
    (async () => {
      try {
        const r = await fetchWithTimeout(
          `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`, 5000);
        return r.ok ? normalizeOpenAlex(await r.json()) : null;
      } catch { return null; }
    })(),
  ]);
  // Do not attach another publication's metadata if a provider returns a mismatch.
  const records = [crossref, openalex].filter((r): r is Normalized => r !== null && r.doi === doi);
  return records.length ? dedupe(records)[0] : null;
}

// `saveSource` used to be an action that just delegated to a mutation
// — pointless indirection since the write itself is transactional
// and needs no Node runtime. It now lives on researchSources as a
// public mutation (`saveSearchResult`); the client calls that
// directly. Removed from this file.

// ─── Provider implementations ───────────────────────────────────────

type Normalized = {
  provider: Provider;
  externalId: string;
  title: string;
  authors: string[];
  year?: number;
  doi?: string;
  url?: string;
  abstract?: string;
  journal?: string;
  citationCount?: number;
  relevance: number;
  provenance?: Provenance[];
  openAccess?: OpenAccess;
};

async function runProvider(
  provider: Provider,
  query: string,
  limit: number,
): Promise<Normalized[]> {
  switch (provider) {
    case "crossref":
      return await searchCrossref(query, limit);
    case "openalex":
      return await searchOpenAlex(query, limit);
    case "arxiv":
      return await searchArxiv(query, limit);
    case "semantic-scholar":
      return await searchSemanticScholar(query, limit);
  }
}

async function searchCrossref(
  query: string,
  limit: number,
): Promise<Normalized[]> {
  const url =
    `https://api.crossref.org/works` +
    `?query=${encodeURIComponent(query)}` +
    `&rows=${limit}` +
    // A polite mailto is Crossref's recommended way to identify a client.
    `&mailto=hello@somverba.ai`;
  const r = await fetchWithTimeout(url, 8000);
  if (!r.ok) return [];
  const json = (await r.json()) as {
    message?: { items?: unknown[] };
  };
  const items = json.message?.items ?? [];
  return items
    .slice(0, limit)
    .map((item, i) => normalizeCrossref(item, items.length - i));
}

function normalizeCrossref(item: unknown, defaultRelevance = 1): Normalized {
  const it = item as {
    DOI?: string;
    title?: string[];
    author?: { given?: string; family?: string }[];
    issued?: { "date-parts"?: number[][] };
    URL?: string;
    abstract?: string;
    "container-title"?: string[];
    "is-referenced-by-count"?: number;
  };
  const year = it.issued?.["date-parts"]?.[0]?.[0];
  const citationCount = it["is-referenced-by-count"] ?? 0;
  return observe({
    provider: "crossref",
    externalId: it.DOI ?? "",
    title: it.title?.[0] ?? "(untitled)",
    authors: (it.author ?? []).map((a) =>
      [a.given, a.family].filter(Boolean).join(" "),
    ),
    year,
    doi: it.DOI,
    url: it.URL ?? (it.DOI ? `https://doi.org/${it.DOI}` : undefined),
    abstract: it.abstract
      ?.replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
    journal: it["container-title"]?.[0],
    citationCount,
    relevance: defaultRelevance + Math.log1p(citationCount),
  });
}

async function searchOpenAlex(
  query: string,
  limit: number,
): Promise<Normalized[]> {
  const url =
    `https://api.openalex.org/works` +
    `?search=${encodeURIComponent(query)}` +
    `&per_page=${limit}` +
    `&mailto=hello@somverba.ai`;
  const r = await fetchWithTimeout(url, 8000);
  if (!r.ok) return [];
  const json = (await r.json()) as { results?: unknown[] };
  return (json.results ?? [])
    .slice(0, limit)
    .map((item, i) => normalizeOpenAlex(item, limit - i));
}

function normalizeOpenAlex(item: unknown, defaultRelevance = 1): Normalized {
  const it = item as {
    id?: string;
    title?: string;
    doi?: string;
    publication_year?: number;
    authorships?: { author?: { display_name?: string } }[];
    abstract_inverted_index?: Record<string, number[]>;
    primary_location?: { source?: { display_name?: string } };
    best_oa_location?: { is_oa?: boolean; landing_page_url?: string | null;
      pdf_url?: string | null; license?: string | null; version?: string | null } | null;
    cited_by_count?: number;
  };
  const citationCount = it.cited_by_count ?? 0;
  // OpenAlex ships abstracts as inverted indices; reconstruct.
  const abstract = it.abstract_inverted_index
    ? invertedIndexToText(it.abstract_inverted_index)
    : undefined;
  return observe({
    openAccess: openAlexLocation(it.best_oa_location),
    provider: "openalex",
    externalId: it.id ?? "",
    title: it.title ?? "(untitled)",
    authors: (it.authorships ?? []).map((a) => a.author?.display_name ?? ""),
    year: it.publication_year,
    doi: it.doi?.replace(/^https:\/\/doi\.org\//i, ""),
    url: it.doi ?? undefined,
    abstract,
    journal: it.primary_location?.source?.display_name,
    citationCount,
    relevance: defaultRelevance + Math.log1p(citationCount),
  });
}

function invertedIndexToText(index: Record<string, number[]>): string {
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const p of positions) words[p] = word;
  }
  return words.filter(Boolean).join(" ");
}

async function searchArxiv(
  query: string,
  limit: number,
): Promise<Normalized[]> {
  const url =
    `http://export.arxiv.org/api/query` +
    `?search_query=all:${encodeURIComponent(query)}` +
    `&max_results=${limit}`;
  const r = await fetchWithTimeout(url, 8000);
  if (!r.ok) return [];
  const xml = await r.text();
  // Lightweight Atom parser — no XML lib in Node runtime, and the
  // arXiv feed shape is stable. Grabs id/title/summary/published/
  // authors from each <entry>. Robust to whitespace variations.
  const entries = xml.split(/<entry>/).slice(1);
  return entries.slice(0, limit).map((entry, i) => {
    const id = firstMatch(entry, /<id>([^<]+)<\/id>/);
    const title = firstMatch(entry, /<title>([^<]+)<\/title>/)
      .replace(/\s+/g, " ")
      .trim();
    const summary = firstMatch(entry, /<summary>([^<]+)<\/summary>/)
      .replace(/\s+/g, " ")
      .trim();
    const published = firstMatch(entry, /<published>([^<]+)<\/published>/);
    const authorNames: string[] = [];
    const authorRegex = /<author>\s*<name>([^<]+)<\/name>/g;
    let m: RegExpExecArray | null;
    while ((m = authorRegex.exec(entry)) !== null) authorNames.push(m[1]);
    const year = published ? Number(published.slice(0, 4)) : undefined;
    return observe({
      provider: "arxiv" as const,
      externalId: id,
      title: title || "(untitled)",
      authors: authorNames,
      year: Number.isNaN(year) ? undefined : year,
      url: id,
      abstract: summary,
      relevance: limit - i,
    });
  });
}

function firstMatch(text: string, re: RegExp): string {
  const m = text.match(re);
  return m ? m[1].trim() : "";
}

async function searchSemanticScholar(
  query: string,
  limit: number,
): Promise<Normalized[]> {
  // Public endpoint (no API key needed for modest volumes).
  const url =
    `https://api.semanticscholar.org/graph/v1/paper/search` +
    `?query=${encodeURIComponent(query)}` +
    `&limit=${limit}` +
    `&fields=title,authors,year,externalIds,abstract,venue,citationCount,url`;
  const r = await fetchWithTimeout(url, 8000, {
    "User-Agent": "SomVerba-AI/1.0 (hello@somverba.ai)",
  });
  if (!r.ok) return [];
  const json = (await r.json()) as {
    data?: {
      paperId?: string;
      title?: string;
      authors?: { name?: string }[];
      year?: number;
      externalIds?: { DOI?: string };
      abstract?: string;
      venue?: string;
      citationCount?: number;
      url?: string;
    }[];
  };
  return (json.data ?? []).slice(0, limit).map((p, i) => observe({
    provider: "semantic-scholar" as const,
    externalId: p.paperId ?? "",
    title: p.title ?? "(untitled)",
    authors: (p.authors ?? []).map((a) => a.name ?? ""),
    year: p.year,
    doi: p.externalIds?.DOI,
    url: p.url,
    abstract: p.abstract ?? undefined,
    journal: p.venue,
    citationCount: p.citationCount,
    relevance: (limit - i) + Math.log1p(p.citationCount ?? 0),
  }));
}

// ─── Helpers ────────────────────────────────────────────────────────

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
): Promise<T> {
  return await Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), ms),
    ),
  ]);
}

async function fetchWithTimeout(
  url: string,
  ms: number,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...extraHeaders,
      },
    });
  } finally {
    clearTimeout(t);
  }
}

/** Automatic merging requires a stable identifier, never a title alone. */
export function dedupe(results: Normalized[]): Normalized[] {
  const byKey = new Map<string, Normalized>();
  for (const r of results) {
    const key = sourceKey(r.provider, r.externalId, r.doi) ?? `unidentified:${byKey.size}`;
    const existing = byKey.get(key);
    if (!existing) { byKey.set(key, r); continue; }
    const best = r.relevance > existing.relevance ? r : existing;
    byKey.set(key, {
      ...best,
      provenance: mergeProvenance(existing.provenance, r.provenance),
      openAccess: best.openAccess ?? existing.openAccess ?? r.openAccess,
    });
  }
  return [...byKey.values()];
}

function observe(record: Normalized): Normalized {
  const retrievedAt = Date.now();
  return {
    ...record,
    openAccess: record.openAccess ? { ...record.openAccess, provider: record.provider, retrievedAt } : undefined,
    doi: validDoi(record.doi),
    url: safeWebUrl(record.url),
    provenance: [{
      provider: record.provider,
      externalId: record.externalId.slice(0, 2048),
      retrievedAt,
      title: record.title.slice(0, 2000),
      authors: record.authors.slice(0, 100).map(a => a.slice(0, 300)),
      year: record.year,
      doi: record.doi?.slice(0, 2048),
      journal: record.journal?.slice(0, 2000),
      abstract: record.abstract?.slice(0, 8000),
    }],
  };
}

function openAlexLocation(location?: {
  is_oa?: boolean; landing_page_url?: string | null; pdf_url?: string | null;
  license?: string | null; version?: string | null;
} | null): OpenAccess | undefined {
  if (!location?.is_oa) return undefined;
  const url = safeWebUrl(location.pdf_url) ?? safeWebUrl(location.landing_page_url);
  return url ? { url, license: location.license?.slice(0, 200) || undefined,
    version: location.version?.slice(0, 200) || undefined } : undefined;
}

function isValidDoi(doi: string): boolean {
  return validDoi(doi) !== undefined;
}
