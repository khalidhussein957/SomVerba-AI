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
      return { inserted: 0, skipped: 0, format: "unknown" as const };
    }
    const entries =
      format === "ris" ? parseRis(text) : parseBibtex(text);

    let inserted = 0;
    let skipped = 0;
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.title || entry.title.trim().length === 0) {
        skipped++;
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
      inserted++;
    }
    return { inserted, skipped, format };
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

  const commit = () => {
    if (current === null) return;
    if (authors.length > 0) current.authors = [...authors];
    entries.push(current);
    current = null;
    authors.length = 0;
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
        current.pages = current.pages
          ? `${value}-${current.pages}`
          : value;
        break;
      case "EP":
        current.pages = current.pages ? `${current.pages}-${value}` : value;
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
  const entries: ParsedEntry[] = [];
  const rx = /@(\w+)\s*\{([^,]*),([\s\S]*?)\n\s*\}\s*(?=@|\s*$)/g;
  let match: RegExpExecArray | null;
  while ((match = rx.exec(text)) !== null) {
    const kind = match[1].toLowerCase();
    if (kind === "comment" || kind === "preamble" || kind === "string") continue;
    const body = match[3];
    const fields = parseBibtexFields(body);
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
