import {afterEach,expect,test,vi} from "vitest";
import {dedupe,searchResearch,resolveDoi} from "./research-providers";
import {normalizeDoi,safeWebUrl} from "./research-metadata";
afterEach(()=>vi.unstubAllGlobals());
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
  stubProviders();
  const results = await searchResearch( { query: "example", limit: 1, providers: ["crossref", "openalex", "semantic-scholar"] });
  expect(results).toHaveLength(1);
  const r = results[0];
  expect(r.provider).toBe("crossref");
  expect(r.provenance?.map(p => p.title)).toEqual(["Crossref title", "OpenAlex title"]);
  expect(r.openAccess).toMatchObject({ url: "https://repo.example/paper.pdf", version: "acceptedVersion" });

});

test.each([null, { is_oa: false, pdf_url: "https://example.org/closed" }, { is_oa: true, pdf_url: "javascript:alert(1)" }])("does not invent OA links for missing, closed, or unsafe locations", async location => {
  stubProviders(location);
  const [r] = await searchResearch( { query: "example", providers: ["openalex"] });
  expect(r.openAccess).toBeUndefined();
});

test("DOI lookup and DOI search retain OpenAlex access metadata", async () => {
  stubProviders();
  const [r] = await searchResearch({query:"https://doi.org/10.1234/EXAMPLE"});
  expect(r?.provenance).toHaveLength(2);
  expect(r?.openAccess?.url).toBe("https://repo.example/paper.pdf");
  const [hit] = await searchResearch( { query: "10.1234/example" });
  expect(hit.openAccess).toMatchObject({ url: r?.openAccess?.url, provider: "openalex", version: r?.openAccess?.version });
  expect(hit.openAccess?.retrievedAt).toBe(hit.provenance?.find(p => p.provider === "openalex")?.retrievedAt);
});

test("OA landing pages retain explicit licenses when no PDF is available", async () => {
  stubProviders({ is_oa: true, pdf_url: null, landing_page_url: "https://repo.example/record/1", license: "cc-by", version: "publishedVersion" });
  const [r] = await searchResearch( { query: "example", providers: ["openalex"] });
  expect(r.openAccess).toMatchObject({ url: "https://repo.example/record/1", license: "cc-by", version: "publishedVersion" });
});

test.each(["unavailable", "wrong DOI"])("DOI lookup keeps Crossref when OpenAlex is %s", async mode => {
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
  const r = await resolveDoi("10.1234/example");
  expect(r?.title).toBe("Crossref title");
  expect(r?.provenance).toHaveLength(1);
  expect(r?.openAccess).toBeUndefined();
});



test.each(["javascript:alert(1)","data:text/html,test","https://user:secret@example.org/file","not a url"])("rejects unsafe access URL %s",url=>expect(safeWebUrl(url)).toBeUndefined());
