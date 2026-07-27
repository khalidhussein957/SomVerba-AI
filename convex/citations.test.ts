/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import {
  formatBibliographyEntry,
  formatInTextCitation,
  type CitationRecord,
} from "./citationFormatters";
import { auditText } from "./citations";
import type { Doc, Id } from "./_generated/dataModel";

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
