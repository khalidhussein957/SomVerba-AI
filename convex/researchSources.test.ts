/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { dedupe } from "./ai/research";
import { normalizeDoi, safeWebUrl, type Provenance } from "./researchMetadata";

const modules = import.meta.glob("./**/*.ts");
const rateModules = import.meta.glob("../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function setup() {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);
  const ids = await t.run(async ctx => {
    const userId = await ctx.db.insert("users", { email: "research@example.com" });
    const outsider = await ctx.db.insert("users", { email: "other@example.com" });
    const viewer = await ctx.db.insert("users", { email: "viewer@example.com" });
    const workspaceId = await ctx.db.insert("workspaces", { name: "Research", ownerUserId: userId, personal: false });
    const otherWorkspace = await ctx.db.insert("workspaces", { name: "Other", ownerUserId: userId, personal: false });
    for (const w of [workspaceId, otherWorkspace]) {
      await ctx.db.insert("workspaceMembers", { workspaceId: w, userId, role: "admin" });
    }
    await ctx.db.insert("workspaceMembers", { workspaceId, userId: viewer, role: "viewer" });
    const documentId = await ctx.db.insert("documents", { userId, workspaceId, title: "Draft", contentJson: "{}", updatedAt: 1 });
    return { userId, outsider, viewer, workspaceId, otherWorkspace, documentId };
  });
  return { t, ...ids, user: t.withIdentity({ subject: ids.userId, issuer: "test" }) };
}

const observation = (provider: Provenance["provider"], title = "Original title"): Provenance => ({
  provider, externalId: provider === "crossref" ? "10.1234/example" : "https://openalex.org/W1",
  title, authors: ["Author"], retrievedAt: 1000, doi: "10.1234/example", abstract: "Original abstract",
});
const record = { title: "Saved title", authors: ["Author"], content: "Edited abstract", doi: "10.1234/example", origin: "crossref" as const };

test("canonical DOI merges providers and preserves saved fields and alternate observations", async () => {
  const { user, workspaceId } = await setup();
  const first = await user.mutation(api.researchSources.saveSearchResult, {
    ...record, workspaceId, doi: " HTTPS://DOI.ORG/10.1234/EXAMPLE ", provenance: [observation("crossref")],
  });
  const second = await user.mutation(api.researchSources.saveSearchResult, {
    ...record, workspaceId, doi: "doi: 10.1234/example", title: "Conflicting title", content: "A much longer provider abstract that must not replace an edit",
    origin: "openalex", provenance: [observation("openalex", "Conflicting title")],
    openAccess: { url: "https://repository.example/paper.pdf", version: "acceptedVersion" },
  });
  expect(second).toBe(first);
  const [saved] = await user.query(api.researchSources.listForWorkspace, { workspaceId });
  expect(saved).toMatchObject({ title: record.title, content: record.content, doi: "10.1234/example" });
  expect(saved.provenance?.map(p => p.title)).toEqual(["Original title", "Conflicting title"]);
  expect(saved.openAccess?.license).toBeUndefined();
  expect(saved.openAccess?.version).toBe("acceptedVersion");
  const page = await user.query(api.researchSources.listPageForWorkspace, { workspaceId, paginationOpts: { numItems: 25, cursor: null } });
  expect(page.page[0].provenance).toEqual(saved.provenance);
});

test("repeat saves retain one latest observation per provider and keep known access links", async () => {
  const { user, workspaceId } = await setup();
  for (const retrievedAt of [1000, 2000, 1500]) {
    await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId,
      provenance: [{ ...observation("crossref", String(retrievedAt)), retrievedAt }],
      ...(retrievedAt === 1000 ? { openAccess: { url: "https://example.org/paper", license: "cc-by" } } : {}),
    });
  }
  const [saved] = await user.query(api.researchSources.listForWorkspace, { workspaceId });
  expect(saved.provenance).toHaveLength(1);
  expect(saved.provenance?.[0].title).toBe("2000");
  expect(saved.openAccess?.license).toBe("cc-by");
});

test("identical titles without stable IDs stay separate; provider IDs are idempotent", async () => {
  const { user, workspaceId } = await setup();
  const noDoi = { ...record, workspaceId, doi: undefined };
  const first = await user.mutation(api.researchSources.saveSearchResult, noDoi);
  expect(await user.mutation(api.researchSources.saveSearchResult, noDoi)).not.toBe(first);
  const identified = { ...noDoi, origin: "arxiv" as const, externalId: "https://arxiv.org/abs/1234.5678v1" };
  const id = await user.mutation(api.researchSources.saveSearchResult, identified);
  expect(await user.mutation(api.researchSources.saveSearchResult, identified)).toBe(id);
  expect(await user.mutation(api.researchSources.saveSearchResult, { ...identified, externalId: "https://arxiv.org/abs/1234.5678v2" })).not.toBe(id);
});

test("deduplication respects workspace and document scope", async () => {
  const { user, workspaceId, otherWorkspace, documentId } = await setup();
  const workspace = await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId });
  const document = await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId, documentId });
  const other = await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId: otherWorkspace });
  expect(new Set([workspace, document, other]).size).toBe(3);
  expect((await user.query(api.researchSources.listForDocument, { documentId }))[0]._id).toBe(document);
  await expect(user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId: otherWorkspace, documentId })).rejects.toThrow("Document not in that workspace");
});

test("legacy canonical DOI rows gain provenance without duplication", async () => {
  const { user, t, workspaceId, userId } = await setup();
  const legacy = await t.run(ctx => ctx.db.insert("researchSources", { ...record, workspaceId, userId, updatedAt: 1 }));
  expect(await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId, provenance: [observation("crossref")] })).toBe(legacy);
});

test("provenance and access links cannot be read or written outside workspace permissions", async () => {
  const { t, user, workspaceId, outsider, viewer } = await setup();
  await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId, provenance: [observation("crossref")] });
  for (const identity of [undefined, outsider, viewer]) {
    const client = identity ? t.withIdentity({ subject: identity, issuer: "test" }) : t;
    await expect(client.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId })).rejects.toThrow();
    if (identity !== viewer) await expect(client.query(api.researchSources.listForWorkspace, { workspaceId })).rejects.toThrow();
  }
});

test.each(["javascript:alert(1)", "data:text/html,test", "https://user:secret@example.org/file", "not a url"])("rejects unsafe access URL %s", async url => {
  const { user, workspaceId } = await setup();
  expect(safeWebUrl(url)).toBeUndefined();
  await expect(user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId, openAccess: { url } })).rejects.toThrow("Invalid open-access link");
});

test("rejects oversized observations rather than growing source documents indefinitely", async () => {
  const { user, workspaceId } = await setup();
  await expect(user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId,
    provenance: [{ ...observation("crossref"), abstract: "x".repeat(8001) }],
  })).rejects.toThrow("Invalid provider observation");
});

test("search deduplication never conflates titles, missing IDs, or distinct DOIs", () => {
  const base = { provider: "crossref" as const, externalId: "", title: "Same title", authors: [], relevance: 1 };
  expect(dedupe([base, base])).toHaveLength(2);
  expect(dedupe([{ ...base, doi: "10.1234/a" }, { ...base, doi: "10.1234/b" }])).toHaveLength(2);
  expect(dedupe([{ ...base, title: "عنوان" }, { ...base, title: "عنوان آخر" }])).toHaveLength(2);
  expect(normalizeDoi(" doi: 10.1234/ABC ")).toBe("10.1234/abc");
});

function stubProviders(oa: unknown = { is_oa: true, pdf_url: "https://repo.example/paper.pdf", license: null, version: "acceptedVersion" }) {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input.includes("api.crossref.org")) {
      const item = { DOI: "10.1234/example", title: ["Crossref title"], author: [{ family: "Author" }], "is-referenced-by-count": 50 };
      return Response.json({ message: input.includes("?query=") ? { items: [item] } : item });
    }
    if (input.includes("api.openalex.org")) {
      const item = { id: "https://openalex.org/W1", doi: "https://doi.org/10.1234/example", title: "OpenAlex title", best_oa_location: oa };
      return Response.json(input.includes("?search=") ? { results: [item] } : item);
    }
    throw new Error("Provider unavailable");
  }));
}

test("search merges provenance and OA links even when the winning record has no OA link", async () => {
  const { user, workspaceId } = await setup();
  stubProviders();
  const results = await user.action(api.ai.research.search, { query: "example", limit: 1, providers: ["crossref", "openalex", "semantic-scholar"] });
  expect(results).toHaveLength(1);
  const r = results[0];
  expect(r.provider).toBe("crossref");
  expect(r.provenance?.map(p => p.title)).toEqual(["Crossref title", "OpenAlex title"]);
  expect(r.openAccess).toMatchObject({ url: "https://repo.example/paper.pdf", version: "acceptedVersion" });
  await user.mutation(api.researchSources.saveSearchResult, { workspaceId, title: r.title, content: r.abstract ?? "", origin: r.provider,
    doi: r.doi, externalId: r.externalId, provenance: r.provenance, openAccess: r.openAccess });
  const [saved] = await user.query(api.researchSources.listForWorkspace, { workspaceId });
  expect(saved.provenance).toEqual(r.provenance);
  expect(saved.openAccess).toEqual(r.openAccess);
});

test.each([null, { is_oa: false, pdf_url: "https://example.org/closed" }, { is_oa: true, pdf_url: "javascript:alert(1)" }])("does not invent OA links for missing, closed, or unsafe locations", async location => {
  const { user } = await setup();
  stubProviders(location);
  const [r] = await user.action(api.ai.research.search, { query: "example", providers: ["openalex"] });
  expect(r.openAccess).toBeUndefined();
});

test("DOI lookup and DOI search retain OpenAlex access metadata", async () => {
  const { user } = await setup();
  stubProviders();
  const r = await user.action(api.ai.research.lookupDoi, { doi: "https://doi.org/10.1234/EXAMPLE" });
  expect(r?.provenance).toHaveLength(2);
  expect(r?.openAccess?.url).toBe("https://repo.example/paper.pdf");
  const [hit] = await user.action(api.ai.research.search, { query: "10.1234/example" });
  expect(hit.openAccess).toMatchObject({ url: r?.openAccess?.url, provider: "openalex", version: r?.openAccess?.version });
  expect(hit.openAccess?.retrievedAt).toBe(hit.provenance?.find(p => p.provider === "openalex")?.retrievedAt);
});

test("OA landing pages retain explicit licenses when no PDF is available", async () => {
  const { user } = await setup();
  stubProviders({ is_oa: true, pdf_url: null, landing_page_url: "https://repo.example/record/1", license: "cc-by", version: "publishedVersion" });
  const [r] = await user.action(api.ai.research.search, { query: "example", providers: ["openalex"] });
  expect(r.openAccess).toMatchObject({ url: "https://repo.example/record/1", license: "cc-by", version: "publishedVersion" });
});

test.each(["unavailable", "wrong DOI"])("DOI lookup keeps Crossref when OpenAlex is %s", async mode => {
  const { user } = await setup();
  stubProviders();
  const originalFetch = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    if (input.includes("openalex.org")) {
      if (mode === "unavailable") throw new Error("offline");
      return Response.json({ id: "W2", doi: "https://doi.org/10.1234/other", title: "Unrelated",
        best_oa_location: { is_oa: true, pdf_url: "https://example.org/wrong.pdf" } });
    }
    return originalFetch(input, init);
  }));
  const r = await user.action(api.ai.research.lookupDoi, { doi: "10.1234/example" });
  expect(r?.title).toBe("Crossref title");
  expect(r?.provenance).toHaveLength(1);
  expect(r?.openAccess).toBeUndefined();
});


test.each(["10.1234/EXAMPLE", "https://doi.org/10.1234/EXAMPLE", "doi: 10.1234/EXAMPLE"])("legacy DOI %s reuses the original source ID", async doi => {
  const { user, t, workspaceId, userId } = await setup();
  const id = await t.run(ctx => ctx.db.insert("researchSources", { ...record, doi, workspaceId, userId, updatedAt: 1 }));
  expect(await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId })).toBe(id);
  expect((await user.query(api.researchSources.listForWorkspace, { workspaceId }))[0].doi).toBe(record.doi);
});

test("provider identity survives DOI enrichment and subsequent DOI-less refresh", async () => {
  const { user, workspaceId } = await setup();
  const input = { ...record, workspaceId, origin: "openalex" as const, externalId: "https://openalex.org/W1" };
  const id = await user.mutation(api.researchSources.saveSearchResult, { ...input, doi: undefined });
  expect(await user.mutation(api.researchSources.saveSearchResult, input)).toBe(id);
  expect(await user.mutation(api.researchSources.saveSearchResult, { ...input, doi: undefined })).toBe(id);
  const [saved] = await user.query(api.researchSources.listForWorkspace, { workspaceId });
  expect(saved.doi).toBe(record.doi);
  await expect(user.mutation(api.researchSources.saveSearchResult, { ...input, doi: "10.1234/other" })).rejects.toThrow("conflicts");
});

test("conflicting DOI and provider matches do not silently merge source references", async () => {
  const { user, workspaceId } = await setup();
  await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId });
  const input = { ...record, workspaceId, origin: "openalex" as const, externalId: "W1" };
  await user.mutation(api.researchSources.saveSearchResult, { ...input, doi: undefined });
  await expect(user.mutation(api.researchSources.saveSearchResult, input)).rejects.toThrow("different saved sources");
  expect(await user.query(api.researchSources.listForWorkspace, { workspaceId })).toHaveLength(2);
});

test("older OA observations cannot overwrite newer URLs, licenses, or versions", async () => {
  const { user, workspaceId } = await setup();
  for (const retrievedAt of [2000, 1000]) {
    await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId, origin: "openalex",
      provenance: [{ ...observation("openalex"), retrievedAt }],
      openAccess: { url: `https://example.org/${retrievedAt}`, license: retrievedAt === 2000 ? "cc-by" : "cc-by-nc",
        version: retrievedAt === 2000 ? "publishedVersion" : "submittedVersion" } });
  }
  const [saved] = await user.query(api.researchSources.listForWorkspace, { workspaceId });
  expect(saved.provenance?.[0].retrievedAt).toBe(2000);
  expect(saved.openAccess).toMatchObject({ url: "https://example.org/2000", license: "cc-by", version: "publishedVersion", retrievedAt: 2000, provider: "openalex" });
});

test("bibliography retains distinct same-title sources and unidentified publications", async () => {
  const { user, workspaceId } = await setup();
  for (const [externalId, year] of [["W1", 2020], ["W2", 2024], [undefined, 2025], [undefined, 2026]] as const) {
    await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId,
      doi: undefined, origin: "openalex", externalId, year });
  }
  expect(await user.query(api.citations.renderAll, { workspaceId, style: "apa" })).toHaveLength(4);
});

test("RIS and BibTeX imports normalize DOI wrappers and share search deduplication", async () => {
  const { user, workspaceId } = await setup();
  const imported = await user.mutation(api.citationImport.importRefs, { workspaceId,
    text: "TY  - JOUR\nTI  - Imported\nDO  - https://doi.org/10.1234/EXAMPLE\nER  -" });
  expect(imported.inserted).toBe(1);
  const [original] = await user.query(api.researchSources.listForWorkspace, { workspaceId });
  expect(original.doi).toBe(record.doi);
  expect(await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId })).toBe(original._id);
  const repeated = await user.mutation(api.citationImport.importRefs, { workspaceId,
    text: '@article{test, title={Imported}, doi={doi: 10.1234/EXAMPLE}}' });
  expect(repeated.duplicates).toBe(1);
});

test("bounded migration preserves IDs and evidence, is resumable and idempotent", async () => {
  vi.useFakeTimers();
  const { t, user, userId, workspaceId } = await setup();
  const ids = await t.run(async ctx => {
    const ids = [];
    for (let i = 0; i < 105; i++) ids.push(await ctx.db.insert("researchSources", {
      ...record, doi: `https://doi.org/10.1234/ITEM${i}`, userId, workspaceId, updatedAt: 1 }));
    await ctx.db.insert("claimEvidence", { workspaceId, sourceId: ids[0], claim: "Keep reference", role: "supporting" });
    return ids;
  });
  await expect(user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId })).rejects.toThrow("migration");
  await t.mutation(internal.researchSources.backfillIdentifiers, {});
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  await t.mutation(internal.researchSources.backfillIdentifiers, {});
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  await t.run(async ctx => {
    expect(await ctx.db.get(ids[0])).toMatchObject({ doi: "10.1234/item0", identityVersion: 1 });
    expect(await ctx.db.get(ids[104])).toMatchObject({ doi: "10.1234/item104", identityVersion: 1 });
    expect((await ctx.db.query("claimEvidence").collect())[0].sourceId).toBe(ids[0]);
    expect(await ctx.db.query("researchSources").collect()).toHaveLength(105);
  });
  // Migration must restore the public write paths, not just update stored fields.
  expect(await user.mutation(api.researchSources.saveSearchResult, {
    ...record, workspaceId, doi: "https://doi.org/10.1234/ITEM104",
  })).toBe(ids[104]);
  expect(await user.mutation(api.citationImport.importRefs, {
    workspaceId, text: "TY  - JOUR\nTI  - Existing migrated source\nDO  - doi: 10.1234/ITEM0\nER  -",
  })).toMatchObject({ inserted: 0, duplicates: 1 });
  await t.run(async ctx => {
    expect(await ctx.db.query("researchSources").collect()).toHaveLength(105);
  });
});


test("new manual sources do not accumulate migration work", async () => {
  const { user, workspaceId } = await setup();
  for (let i = 0; i < 101; i++) await user.mutation(api.researchSources.create, {
    workspaceId, title: `Manual ${i}`, content: "" });
  await expect(user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId })).resolves.toBeTruthy();
});

test("stale access cannot overwrite legacy OA data with a newer provider observation", async () => {
  const { user, t, userId, workspaceId } = await setup();
  await t.run(ctx => ctx.db.insert("researchSources", { ...record, userId, workspaceId, updatedAt: 1,
    provenance: [{ ...observation("openalex"), retrievedAt: 2000 }],
    openAccess: { url: "https://example.org/new" } }));
  await user.mutation(api.researchSources.saveSearchResult, { ...record, workspaceId,
    provenance: [{ ...observation("openalex"), retrievedAt: 1000 }],
    openAccess: { url: "https://example.org/old" } });
  const [saved] = await user.query(api.researchSources.listForWorkspace, { workspaceId });
  expect(saved.openAccess?.url).toBe("https://example.org/new");
});


test("DOI matches acquire a newly supplied provider identifier", async () => {
  const { user, workspaceId } = await setup();
  const input = { ...record, workspaceId, origin: "openalex" as const };
  const id = await user.mutation(api.researchSources.saveSearchResult, input);
  expect(await user.mutation(api.researchSources.saveSearchResult, { ...input, externalId: "W1" })).toBe(id);
  expect(await user.mutation(api.researchSources.saveSearchResult, { ...input, externalId: "W1", doi: undefined })).toBe(id);
});
