/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
import schema from "./schema";
import {
  formatBibliographyEntry,
  formatInTextCitation,
  type CitationRecord,
} from "./citationFormatters";
import { auditText } from "./citations";
import type { Doc, Id } from "./_generated/dataModel";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
  return t;
}

const sample: CitationRecord = {
  title: "Deep learning",
  authors: ["Yann LeCun", "Yoshua Bengio", "Geoffrey Hinton"],
  year: 2015,
  journal: "Nature",
  volume: "521",
  issue: "7553",
  pages: "436-444",
  doi: "10.1038/nature14539",
};

describe("citation formatters", () => {
  test("APA in-text uses (Family et al., YYYY) for multi-author", () => {
    expect(formatInTextCitation(sample, "apa")).toBe("(LeCun et al., 2015)");
  });

  test("MLA in-text drops the year", () => {
    expect(formatInTextCitation(sample, "mla")).toBe("(LeCun et al.)");
  });

  test("APA bibliography renders authors, year, title, journal, DOI", () => {
    const entry = formatBibliographyEntry(sample, "apa");
    expect(entry).toContain("LeCun");
    expect(entry).toContain("2015");
    expect(entry).toContain("Deep learning");
    expect(entry).toContain("Nature");
    expect(entry).toContain("https://doi.org/10.1038/nature14539");
  });

  test("MLA bibliography flips first author to Family, Given", () => {
    const entry = formatBibliographyEntry(sample, "mla");
    expect(entry).toContain("LeCun, Yann");
    expect(entry).toContain('"Deep learning."');
  });

  test("IEEE bibliography uses initials-first for authors", () => {
    const entry = formatBibliographyEntry(sample, "ieee");
    expect(entry).toContain("Y. LeCun");
    expect(entry).toContain("Nature");
    expect(entry).toContain("doi: 10.1038/nature14539");
  });

  test("Chicago bibliography puts year after author, quotes title", () => {
    const entry = formatBibliographyEntry(sample, "chicago");
    expect(entry).toContain("LeCun, Yann");
    expect(entry).toContain("2015");
    expect(entry).toContain('"Deep learning."');
  });

  test("Missing year falls back to n.d. in APA in-text", () => {
    const noYear: CitationRecord = { ...sample, year: undefined };
    expect(formatInTextCitation(noYear, "apa")).toBe(
      "(LeCun et al., n.d.)",
    );
  });

  test("Single-author APA drops et al.", () => {
    const solo: CitationRecord = { ...sample, authors: ["Ada Lovelace"] };
    expect(formatInTextCitation(solo, "apa")).toBe("(Lovelace, 2015)");
  });
});

describe("audit — missing + unused sources", () => {
  const sources = [
    stubSource({
      id: "s1" as Id<"researchSources">,
      title: "Deep learning",
      authors: ["Yann LeCun"],
      year: 2015,
      doi: "10.1038/nature14539",
    }),
    stubSource({
      id: "s2" as Id<"researchSources">,
      title: "Attention is all you need",
      authors: ["Ashish Vaswani"],
      year: 2017,
    }),
  ];

  test("cited natural-language marker resolves; unused source flagged", () => {
    const text = "This builds on prior work (LeCun, 2015).";
    const res = auditText(text, sources);
    expect(res.missing).toHaveLength(0);
    expect(res.unusedSources.map((s) => s.title)).toEqual([
      "Attention is all you need",
    ]);
  });

  test("keyed marker with no matching source is reported missing", () => {
    const text = "As [@nonexistent] argued...";
    const res = auditText(text, sources);
    expect(res.missing).toContain("@nonexistent");
  });

  test("natural marker with wrong year is reported missing", () => {
    const text = "See (LeCun, 2020) for the original.";
    const res = auditText(text, sources);
    expect(res.missing).toContain("(LeCun, 2020)");
  });

  test("multiple markers dedupe in the missing list", () => {
    const text = "[@ghost] earlier and [@ghost] again";
    const res = auditText(text, sources);
    expect(res.missing.filter((m) => m === "@ghost")).toHaveLength(1);
  });
});

// Helper: build a Doc<"researchSources"> stub with just the fields
// citations.audit exercises. Casting is scoped to the test file so
// we don't leak the shim into production paths.
function stubSource(input: {
  id: Id<"researchSources">;
  title: string;
  authors: string[];
  year: number;
  doi?: string;
}): Doc<"researchSources"> {
  return {
    _id: input.id,
    _creationTime: 0,
    workspaceId: "ws" as unknown as Id<"workspaces">,
    userId: "u" as unknown as Id<"users">,
    title: input.title,
    content: "",
    authors: input.authors,
    year: input.year,
    doi: input.doi,
    updatedAt: 0,
  } as Doc<"researchSources">;
}

describe("researchSources.saveSearchResult", () => {
  test("editor can save; viewer is rejected", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-save@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-save@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "SaveTest",
    });
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: wsId,
        userId: bob,
        role: "viewer",
      }),
    );
    // Alice: editor → allowed.
    const id = await asAlice.mutation(api.researchSources.saveSearchResult, {
      workspaceId: wsId,
      title: "Deep learning",
      content: "abstract text",
      authors: ["Yann LeCun"],
      year: 2015,
      doi: "10.1038/nature14539",
      origin: "crossref",
    });
    expect(id).toBeDefined();
    // Bob: viewer → rejected.
    await expect(
      asBob.mutation(api.researchSources.saveSearchResult, {
        workspaceId: wsId,
        title: "Attempted save",
        content: "",
        origin: "manual",
      }),
    ).rejects.toThrow(/editor role/);
  });

  test("dedupe by DOI keeps one row; refreshes content when new is longer", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-dedupe@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Dedupe",
    });
    const first = await asAlice.mutation(
      api.researchSources.saveSearchResult,
      {
        workspaceId: wsId,
        title: "Same paper",
        content: "short",
        doi: "10.9999/dedupe",
        origin: "crossref",
      },
    );
    const second = await asAlice.mutation(
      api.researchSources.saveSearchResult,
      {
        workspaceId: wsId,
        title: "Same paper (again)",
        content: "much longer abstract with more detail",
        doi: "10.9999/dedupe",
        origin: "openalex",
      },
    );
    expect(second).toBe(first);
    const rows = await asAlice.query(
      api.researchSources.listForWorkspace,
      { workspaceId: wsId },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].content).toBe(
      "much longer abstract with more detail",
    );
  });
});

describe("citations.renderAll + renderForDocument", () => {
  test("renderAll returns one entry per unique source, workspace-scoped", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-render@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Render",
    });
    await asAlice.mutation(api.researchSources.saveSearchResult, {
      workspaceId: wsId,
      title: "First",
      authors: ["Ada Lovelace"],
      year: 1843,
      content: "",
      origin: "manual",
    });
    await asAlice.mutation(api.researchSources.saveSearchResult, {
      workspaceId: wsId,
      title: "Second",
      authors: ["Grace Hopper"],
      year: 1952,
      content: "",
      origin: "manual",
    });
    const rendered = await asAlice.query(api.citations.renderAll, {
      workspaceId: wsId,
      style: "apa",
    });
    expect(rendered).toHaveLength(2);
    // Every rendered entry has all three fields populated.
    for (const r of rendered) {
      expect(r.inText).toBeTruthy();
      expect(r.footnote).toBeTruthy();
      expect(r.bibliography).toBeTruthy();
    }
  });

  test("renderForDocument orders by citation-order in the doc", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-order@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Ordered",
    });
    // Save three sources. In the doc, we'll cite them in the
    // opposite order they were saved.
    await asAlice.mutation(api.researchSources.saveSearchResult, {
      workspaceId: wsId,
      title: "Alpha",
      authors: ["Alpha Smith"],
      year: 2020,
      content: "",
      origin: "manual",
    });
    await asAlice.mutation(api.researchSources.saveSearchResult, {
      workspaceId: wsId,
      title: "Bravo",
      authors: ["Bravo Jones"],
      year: 2021,
      content: "",
      origin: "manual",
    });
    await asAlice.mutation(api.researchSources.saveSearchResult, {
      workspaceId: wsId,
      title: "Charlie",
      authors: ["Charlie Brown"],
      year: 2022,
      content: "",
      origin: "manual",
    });
    // Doc cites Charlie, then Alpha, then Bravo.
    const docId = await asAlice.mutation(api.documents.create, {
      workspaceId: wsId,
    });
    await asAlice.mutation(api.documents.updateContent, {
      id: docId,
      contentJson: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "First (Brown, 2022), then (Smith, 2020), and finally (Jones, 2021).",
              },
            ],
          },
        ],
      }),
    });
    const rendered = await asAlice.query(api.citations.renderForDocument, {
      documentId: docId,
      style: "ieee",
    });
    // Order should follow the doc: Charlie → Alpha → Bravo.
    expect(rendered).toHaveLength(3);
    expect(rendered[0].bibliography).toContain("Brown");
    expect(rendered[1].bibliography).toContain("Smith");
    expect(rendered[2].bibliography).toContain("Jones");
  });

  test("audit is case-insensitive on natural surname markers", async () => {
    const src = stubSource({
      id: "sc" as Id<"researchSources">,
      title: "Ada",
      authors: ["Ada Lovelace"],
      year: 1843,
    });
    // Lowercase in the doc should still resolve to the LeCun source.
    const res = auditText("early work (lovelace, 1843) is cited", [src]);
    expect(res.missing).toHaveLength(0);
  });
});

describe("citations.suggest", () => {
  test("ranks own workspace sources by shared words; never another user's", async () => {
    const t = setupTest();
    const { alice, documentId } = await t.run(async (ctx) => {
      const mk = async (email: string) => {
        const userId = await ctx.db.insert("users", { email });
        const workspaceId = await ctx.db.insert("workspaces", {
          name: email,
          ownerUserId: userId,
          personal: true,
        });
        await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "admin" });
        return { userId, workspaceId };
      };
      const a = await mk("alice-suggest@example.com");
      const b = await mk("bob-suggest@example.com");
      const src = (w: typeof a, title: string, content: string, author: string) =>
        ctx.db.insert("researchSources", {
          workspaceId: w.workspaceId,
          userId: w.userId,
          title,
          content,
          authors: [author],
          year: 2020,
          updatedAt: 0,
        });
      await src(a, "Sleep and memory consolidation", "Sleep deprivation impairs memory.", "Ann Walker");
      await src(a, "Caffeine and alertness", "Caffeine improves alertness in memory tasks.", "Bea Cole");
      await src(a, "Urban gardening", "Community gardens in cities.", "Cy Dunn");
      // Bob's source matches the sentence best but must never leak.
      await src(b, "Sleep deprivation memory", "Sleep memory deprivation harms.", "Bob Private");
      const documentId = await ctx.db.insert("documents", {
        userId: a.userId,
        workspaceId: a.workspaceId,
        title: "Essay",
        contentJson: "{}",
        updatedAt: 0,
      });
      return { alice: a.userId, documentId };
    });
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const res = await asAlice.query(api.citations.suggest, {
      documentId,
      text: "Sleep deprivation clearly harms memory.",
      style: "apa",
    });
    // Cole shares only "memory": one word isn't enough to suggest it.
    expect(res.map((r) => r.inText)).toEqual(["(Walker, 2020)"]);
    expect(res[0].snippet.toLowerCase()).toContain("sleep");

    // Stopword-only text suggests nothing.
    expect(
      await asAlice.query(api.citations.suggest, {
        documentId,
        text: "This is that with them.",
        style: "apa",
      }),
    ).toEqual([]);

    // Someone outside the document's workspace is rejected.
    const eve = await t.run((ctx) => ctx.db.insert("users", { email: "eve-suggest@example.com" }));
    await expect(
      t.withIdentity({ subject: eve, issuer: "test" }).query(api.citations.suggest, {
        documentId,
        text: "Sleep deprivation memory",
        style: "apa",
      }),
    ).rejects.toThrow();
  });
});
