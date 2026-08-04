import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { getMembership, roleAtLeast } from "./workspaces";

/**
 * RIS + BibTeX import. Accepts a raw text blob and parses it in one
 * of the two formats (auto-detected from the leading marker). Every
 * successfully-parsed entry becomes a `researchSources` row in the
 * caller's workspace, tagged `origin: "manual"` so the citation
 * engine can render them alongside crossref / openalex results.
 *
 * Returned counts let the client surface a summary toast without a
 * follow-up query:
 *   inserted — number of new rows written
 *   skipped  — number of entries the parser couldn't understand
 */

type ParsedEntry = {
  title: string;
  authors?: string[];
  year?: number;
  doi?: string;
  journal?: string;
  publisher?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  url?: string;
  abstract?: string;
};

export const importRefs = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    /** Raw text — either RIS or BibTeX. Auto-detected. */
    text: v.string(),
  },
  returns: v.object({
    inserted: v.number(),
    skipped: v.number(),
    duplicates: v.number(),
    trimmed: v.number(),
    format: v.union(v.literal("ris"), v.literal("bibtex"), v.literal("unknown")),
  }),
  handler: async (ctx, { workspaceId, text }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const membership = await getMembership(ctx, workspaceId, userId);
    if (membership === null) throw new Error("Not authorized");
    if (!roleAtLeast(membership.role, "editor")) {
      throw new Error("Requires editor role");
    }
    if (text.length > 500_000) {
      throw new Error("Import payload too large (500 KB max).");
    }

    const format = detectFormat(text);
    if (format === "unknown") {
      return {
        inserted: 0,
        skipped: 0,
        duplicates: 0,
        trimmed: 0,
        format: "unknown" as const,
      };
    }
    const rawEntries =
      format === "ris" ? parseRis(text) : parseBibtex(text);

    // Per-mutation write cap. Convex mutations have a soft ceiling
    // around 4k document writes; we cap at 500 to leave plenty of
    // headroom AND to keep the UI feedback loop tight. Anything over
    // the cap is reported back so the client can prompt the user to
    // split the file.
    const MAX_ENTRIES = 500;
    const trimmed = Math.max(0, rawEntries.length - MAX_ENTRIES);
    const entries = rawEntries.slice(0, MAX_ENTRIES);

    // DOI dedup — a repeat import shouldn't double the library. We
    // build a set of already-present DOIs in the workspace ONCE
    // instead of per-entry so the mutation stays O(existing +
    // incoming) rather than O(existing * incoming).
    const existing = await ctx.db
      .query("researchSources")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    const existingDois = new Set(
      existing
        .map((r) => (r.doi ?? "").trim().toLowerCase())
        .filter((d) => d.length > 0),
    );

    let inserted = 0;
    let skipped = 0;
    let duplicates = 0;
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.title || entry.title.trim().length === 0) {
        skipped++;
        continue;
      }
      const doiKey = entry.doi?.trim().toLowerCase();
      if (doiKey && existingDois.has(doiKey)) {
        duplicates++;
        continue;
      }
      await ctx.db.insert("researchSources", {
        workspaceId,
        userId,
        title: entry.title,
        content: entry.abstract ?? "",
        url: entry.url,
        authors: entry.authors,
        year: entry.year,
        doi: entry.doi,
        journal: entry.journal,
        publisher: entry.publisher,
        volume: entry.volume,
        issue: entry.issue,
        pages: entry.pages,
        origin: "manual",
        updatedAt: now,
      });
      if (doiKey) existingDois.add(doiKey);
      inserted++;
    }
    return { inserted, skipped, duplicates, trimmed, format };
  },
});

// ─── Format detection ─────────────────────────────────────────────

function detectFormat(text: string): "ris" | "bibtex" | "unknown" {
  const head = text.trimStart();
  if (/^TY\s+-/.test(head)) return "ris";
  if (/^@\w+\s*\{/.test(head)) return "bibtex";
  return "unknown";
}

// ─── RIS parser ────────────────────────────────────────────────────
//
// RIS uses two-letter tags followed by "  - " and a value. Records
// start with `TY  - ` and end with `ER  - `. Multiple authors appear
// as repeated `AU  - ` lines.

function parseRis(text: string): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  let current: ParsedEntry | null = null;
  const authors: string[] = [];
  // Scratch fields for pages: SP is the start page, EP the end.
  // We keep them separate and assemble the range at commit time so
  // ordering (SP-then-EP vs EP-then-SP) doesn't matter.
  let startPage: string | null = null;
  let endPage: string | null = null;

  const commit = () => {
    if (current === null) return;
    if (authors.length > 0) current.authors = [...authors];
    if (startPage !== null && endPage !== null) {
      current.pages = `${startPage}-${endPage}`;
    } else if (startPage !== null) {
      current.pages = startPage;
    } else if (endPage !== null) {
      current.pages = endPage;
    }
    entries.push(current);
    current = null;
    authors.length = 0;
    startPage = null;
    endPage = null;
  };

  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^([A-Z][A-Z0-9])\s{2}-\s(.*)$/);
    if (!m) continue;
    const tag = m[1];
    const value = m[2].trim();
    if (tag === "TY") {
      if (current) commit();
      current = { title: "" };
      continue;
    }
    if (current === null) continue;
    switch (tag) {
      case "TI":
      case "T1":
      case "BT":
        current.title = value;
        break;
      case "AU":
      case "A1":
        authors.push(value);
        break;
      case "PY":
      case "Y1": {
        const year = Number.parseInt(value.slice(0, 4), 10);
        if (Number.isFinite(year)) current.year = year;
        break;
      }
      case "DO":
        current.doi = value;
        break;
      case "JO":
      case "JF":
      case "T2":
        current.journal = value;
        break;
      case "PB":
        current.publisher = value;
        break;
      case "VL":
        current.volume = value;
        break;
      case "IS":
        current.issue = value;
        break;
      case "SP":
        startPage = value;
        break;
      case "EP":
        endPage = value;
        break;
      case "UR":
        current.url = value;
        break;
      case "AB":
      case "N2":
        current.abstract = value;
        break;
      case "ER":
        commit();
        break;
    }
  }
  if (current) commit();
  return entries;
}

// ─── BibTeX parser ─────────────────────────────────────────────────
//
// Handles the common shape:
//   @article{key,
//     title = {The paper title},
//     author = {Smith, John and Doe, Jane},
//     year = {2023},
//     ...
//   }
// Skips comments and preamble. Braced values may span lines; nested
// braces are preserved.

function parseBibtex(text: string): ParsedEntry[] {
  // The previous regex-based approach missed one-line entries and
  // entries without a trailing newline before the closing brace.
  // We now scan character-by-character: find the next `@kind{`,
  // then use a brace-balanced walker to grab everything up to the
  // matching `}`. That gives us the entry body regardless of
  // formatting quirks.
  const entries: ParsedEntry[] = [];
  let i = 0;
  while (i < text.length) {
    // Seek the next `@` that starts an entry.
    const atIdx = text.indexOf("@", i);
    if (atIdx === -1) break;
    i = atIdx + 1;
    // Read the entry kind (letters only).
    let k = i;
    while (k < text.length && /[A-Za-z]/.test(text[k])) k++;
    const kind = text.slice(i, k).toLowerCase();
    if (!kind) continue;
    i = k;
    // Skip whitespace then require `{` or `(` (BibLaTeX allows both).
    while (i < text.length && /\s/.test(text[i])) i++;
    const open = text[i];
    if (open !== "{" && open !== "(") continue;
    const close = open === "{" ? "}" : ")";
    i++;
    // Balanced walk to find the closing brace at depth 0.
    const bodyStart = i;
    let depth = 1;
    while (i < text.length && depth > 0) {
      const c = text[i];
      if (c === open) depth++;
      else if (c === close) depth--;
      if (depth > 0) i++;
    }
    if (depth !== 0) break; // unterminated
    const body = text.slice(bodyStart, i);
    i++; // consume the close

    if (kind === "comment" || kind === "preamble" || kind === "string") {
      continue;
    }

    // Split off the citation key (up to first comma) and treat the
    // rest as fields. The key is discarded — Zotero-style keys
    // aren't useful downstream.
    const commaIdx = body.indexOf(",");
    const fieldsBody = commaIdx === -1 ? "" : body.slice(commaIdx + 1);
    const fields = parseBibtexFields(fieldsBody);
    if (Object.keys(fields).length === 0) continue;
    const authorList = fields.author
      ? fields.author.split(/\s+and\s+/i).map((a) => a.trim())
      : undefined;
    const year = fields.year
      ? Number.parseInt(fields.year.match(/\d{4}/)?.[0] ?? "", 10)
      : undefined;
    entries.push({
      title: fields.title ?? "",
      authors: authorList,
      year: Number.isFinite(year) ? year : undefined,
      doi: fields.doi,
      journal: fields.journal ?? fields.booktitle,
      publisher: fields.publisher,
      volume: fields.volume,
      issue: fields.number ?? fields.issue,
      pages: fields.pages,
      url: fields.url,
      abstract: fields.abstract,
    });
  }
  return entries;
}

function parseBibtexFields(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < body.length) {
    // skip whitespace + commas
    while (i < body.length && /[,\s]/.test(body[i])) i++;
    if (i >= body.length) break;
    // field name
    const nameMatch = body.slice(i).match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*=/);
    if (!nameMatch) break;
    const name = nameMatch[1].toLowerCase();
    i += nameMatch[0].length;
    while (i < body.length && /\s/.test(body[i])) i++;
    if (i >= body.length) break;
    // value: braced group or quoted string
    let value = "";
    if (body[i] === "{") {
      let depth = 0;
      const start = i;
      while (i < body.length) {
        const c = body[i];
        if (c === "{") depth++;
        else if (c === "}") {
          depth--;
          if (depth === 0) {
            value = body.slice(start + 1, i);
            i++;
            break;
          }
        }
        i++;
      }
    } else if (body[i] === '"') {
      const start = ++i;
      while (i < body.length && body[i] !== '"') i++;
      value = body.slice(start, i);
      if (body[i] === '"') i++;
    } else {
      // bare value up to comma or newline
      const start = i;
      while (i < body.length && body[i] !== "," && body[i] !== "\n") i++;
      value = body.slice(start, i);
    }
    out[name] = cleanBibtexValue(value.trim());
  }
  return out;
}

function cleanBibtexValue(s: string): string {
  return s
    .replace(/[\{\}]/g, "")
    .replace(/\\\&/g, "&")
    .replace(/\\%/g, "%")
    .replace(/\s+/g, " ")
    .trim();
}
