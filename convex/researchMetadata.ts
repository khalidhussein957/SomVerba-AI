import { v, type Infer } from "convex/values";

export const providerValidator = v.union(
  v.literal("crossref"), v.literal("openalex"),
  v.literal("arxiv"), v.literal("semantic-scholar"),
);
export const provenanceValidator = v.object({
  provider: providerValidator,
  externalId: v.string(),
  retrievedAt: v.number(),
  // Selected original bibliographic fields, before cross-provider merging.
  title: v.string(),
  authors: v.array(v.string()),
  year: v.optional(v.number()),
  doi: v.optional(v.string()),
  journal: v.optional(v.string()),
  abstract: v.optional(v.string()),
});
export const openAccessValidator = v.object({
  provider: v.optional(providerValidator),
  retrievedAt: v.optional(v.number()),
  url: v.string(),
  license: v.optional(v.string()),
  version: v.optional(v.string()),
});
export const researchMetadataFields = {
  externalId: v.optional(v.string()),
  provenance: v.optional(v.array(provenanceValidator)),
  openAccess: v.optional(openAccessValidator),
};
export type Provenance = Infer<typeof provenanceValidator>;
export type OpenAccess = Infer<typeof openAccessValidator>;

export function normalizeDoi(input: string): string {
  return input.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "").trim().toLowerCase();
}

export function validDoi(input?: string): string | undefined {
  const doi = normalizeDoi(input ?? "");
  return /^10\.\d{4,9}\/\S+$/i.test(doi) ? doi : undefined;
}

export function safeWebUrl(input?: string | null): string | undefined {
  if (!input || input.length > 2048) return undefined;
  try {
    const url = new URL(input);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

export function sourceKey(provider?: string, externalId?: string, doi?: string): string | undefined {
  const normalized = validDoi(doi);
  if (normalized) return `doi:${normalized}`;
  return provider && provider !== "manual" && provider !== "upload" && externalId?.trim()
    ? `${provider}:${externalId.trim()}` : undefined;
}

// Bounded to one latest observation per supported provider (at most four).
// This records alternate metadata, not an unbounded ingestion event log.
export function mergeProvenance(before: Provenance[] = [], incoming: Provenance[] = []): Provenance[] {
  const latest = new Map<Provenance["provider"], Provenance>();
  for (const item of [...before, ...incoming]) {
    const old = latest.get(item.provider);
    if (!old || item.retrievedAt >= old.retrievedAt) latest.set(item.provider, item);
  }
  return [...latest.values()];
}
