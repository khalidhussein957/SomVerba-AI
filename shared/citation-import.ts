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

export function detectFormat(text: string): "ris" | "bibtex" | "unknown" {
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

export function parseRis(text: string): ParsedEntry[] {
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

export function parseBibtex(text: string): ParsedEntry[] {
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

export function parseBibtexFields(body: string): Record<string, string> {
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
