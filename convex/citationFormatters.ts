/**
 * Citation formatters — pure functions across APA / MLA / IEEE /
 * Chicago (author-date). Called from citations.ts to render a
 * research source into inText, footnote, and bibliography strings.
 *
 * We don't attempt to replicate every subtle rule of each style
 * (that path leads to citeproc-js and 2MB of CSL); we cover the
 * common academic-writing cases and mark deviations in comments.
 */

export type CitationStyle = "apa" | "mla" | "ieee" | "chicago";

export type CitationRecord = {
  title: string;
  authors: string[];
  year?: number;
  journal?: string;
  publisher?: string;
  doi?: string;
  url?: string;
  volume?: string;
  issue?: string;
  pages?: string;
};

export function formatInTextCitation(
  r: CitationRecord,
  style: CitationStyle,
): string {
  const first = firstAuthorSurname(r.authors);
  const many = r.authors.length > 1;
  const year = r.year ?? "n.d.";
  switch (style) {
    case "apa":
    case "chicago":
      // (Smith, 2024) or (Smith et al., 2024)
      if (!first) return `(${year})`;
      return `(${first}${many ? " et al." : ""}, ${year})`;
    case "mla":
      // (Smith) or (Smith et al.) — MLA uses page numbers when
      // present, we omit page-level tracking so it stays coarse.
      if (!first) return "()";
      return `(${first}${many ? " et al." : ""})`;
    case "ieee":
      // IEEE cites by numeric reference — we don't own the numbering
      // (that comes from the bibliography order), so leave a
      // placeholder the client can substitute at render time.
      return "[?]";
  }
}

export function formatFootnote(
  r: CitationRecord,
  style: CitationStyle,
): string {
  // For most styles the footnote form is very close to the
  // bibliography form (Chicago diverges — footnote has more inline
  // punctuation and a comma after the author; the bib entry uses
  // a period). We render the bibliography form for APA/MLA/IEEE
  // and a slightly reworked variant for Chicago.
  if (style === "chicago") {
    const authors = renderAuthorsFootnote(r.authors);
    const parts: string[] = [];
    if (authors) parts.push(authors);
    parts.push(`"${r.title}"`);
    if (r.journal) parts.push(`*${r.journal}*`);
    if (r.year) parts.push(`(${r.year})`);
    if (r.doi) parts.push(`https://doi.org/${r.doi}`);
    else if (r.url) parts.push(r.url);
    return parts.join(", ") + ".";
  }
  return formatBibliographyEntry(r, style);
}

export function formatBibliographyEntry(
  r: CitationRecord,
  style: CitationStyle,
): string {
  switch (style) {
    case "apa":
      return apa(r);
    case "mla":
      return mla(r);
    case "ieee":
      return ieee(r);
    case "chicago":
      return chicago(r);
  }
}

// ─── Per-style formatters ───────────────────────────────────────────

function apa(r: CitationRecord): string {
  // Author, A. A., & Author, B. B. (Year). Title of work. Journal,
  //   volume(issue), pages. https://doi.org/...
  const authors = renderAuthorsApa(r.authors);
  const year = r.year ?? "n.d.";
  const parts: string[] = [];
  if (authors) parts.push(`${authors} (${year}).`);
  else parts.push(`(${year}).`);
  parts.push(`${r.title}.`);
  if (r.journal) {
    let journalBit = `*${r.journal}*`;
    if (r.volume) journalBit += `, ${r.volume}`;
    if (r.issue) journalBit += `(${r.issue})`;
    if (r.pages) journalBit += `, ${r.pages}`;
    parts.push(`${journalBit}.`);
  } else if (r.publisher) {
    parts.push(`${r.publisher}.`);
  }
  const link = r.doi ? `https://doi.org/${r.doi}` : r.url;
  if (link) parts.push(link);
  return parts.join(" ");
}

function mla(r: CitationRecord): string {
  // Author Family, Author Given. "Title." Journal, vol. X, no. Y,
  // Year, pp. pages, url.
  const authors = renderAuthorsMla(r.authors);
  const parts: string[] = [];
  if (authors) parts.push(`${authors}.`);
  parts.push(`"${r.title}."`);
  if (r.journal) {
    let bit = `*${r.journal}*`;
    if (r.volume) bit += `, vol. ${r.volume}`;
    if (r.issue) bit += `, no. ${r.issue}`;
    if (r.year) bit += `, ${r.year}`;
    if (r.pages) bit += `, pp. ${r.pages}`;
    parts.push(`${bit}.`);
  } else if (r.publisher) {
    parts.push(`${r.publisher}${r.year ? `, ${r.year}` : ""}.`);
  }
  const link = r.doi ? `https://doi.org/${r.doi}` : r.url;
  if (link) parts.push(link + ".");
  return parts.join(" ");
}

function ieee(r: CitationRecord): string {
  // The numeric prefix ([1] etc.) is the caller's responsibility;
  // we render the entry body only.
  //
  // A. Author, B. Author, "Title," *Journal*, vol. X, no. Y,
  //   pp. pages, Year. doi:...
  const authors = renderAuthorsIeee(r.authors);
  const parts: string[] = [];
  if (authors) parts.push(`${authors},`);
  parts.push(`"${r.title},"`);
  if (r.journal) {
    let bit = `*${r.journal}*`;
    if (r.volume) bit += `, vol. ${r.volume}`;
    if (r.issue) bit += `, no. ${r.issue}`;
    if (r.pages) bit += `, pp. ${r.pages}`;
    if (r.year) bit += `, ${r.year}`;
    parts.push(bit + ".");
  } else {
    if (r.publisher) parts.push(`${r.publisher},`);
    if (r.year) parts.push(`${r.year}.`);
  }
  if (r.doi) parts.push(`doi: ${r.doi}.`);
  else if (r.url) parts.push(`Available: ${r.url}.`);
  return parts.join(" ");
}

function chicago(r: CitationRecord): string {
  // Author-date bibliography form. Author Family, Author Given. Year.
  // "Title." Journal Volume (Issue): pages. https://doi.org/...
  const authors = renderAuthorsChicago(r.authors);
  const parts: string[] = [];
  if (authors) parts.push(`${authors}.`);
  if (r.year) parts.push(`${r.year}.`);
  parts.push(`"${r.title}."`);
  if (r.journal) {
    let bit = `*${r.journal}*`;
    if (r.volume) bit += ` ${r.volume}`;
    if (r.issue) bit += ` (${r.issue})`;
    if (r.pages) bit += `: ${r.pages}`;
    parts.push(bit + ".");
  } else if (r.publisher) {
    parts.push(`${r.publisher}.`);
  }
  const link = r.doi ? `https://doi.org/${r.doi}` : r.url;
  if (link) parts.push(link + ".");
  return parts.join(" ");
}

// ─── Author rendering helpers ───────────────────────────────────────

function firstAuthorSurname(authors: string[]): string | null {
  if (authors.length === 0) return null;
  const parts = authors[0].trim().split(/\s+/);
  return parts[parts.length - 1] ?? null;
}

function renderAuthorsApa(authors: string[]): string {
  // "Family, F. M." with ampersand before the last one for ≤7,
  // ellipsis + last for more. We stop at 7 to match APA's rule.
  const parts = authors.slice(0, 7).map(authorFamilyInitials);
  if (authors.length > 7) parts.push("… " + authorFamilyInitials(authors[authors.length - 1]));
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")}, & ${parts[parts.length - 1]}`;
}

function renderAuthorsMla(authors: string[]): string {
  // First author "Family, Given", then subsequent "Given Family";
  // uses "et al." if more than 3.
  if (authors.length === 0) return "";
  const first = flipToFamilyFirst(authors[0]);
  if (authors.length === 1) return first;
  if (authors.length > 3) return `${first}, et al`;
  const rest = authors.slice(1);
  return `${first}, ${rest.slice(0, -1).join(", ")}${rest.length > 1 ? "," : ""} and ${rest[rest.length - 1]}`;
}

function renderAuthorsIeee(authors: string[]): string {
  // "F. Family, F. Family, ...". Uses "et al." after 6.
  const parts = authors.slice(0, 6).map(authorInitialsFamily);
  if (authors.length > 6) return `${parts.join(", ")}, et al`;
  return parts.join(", ");
}

function renderAuthorsChicago(authors: string[]): string {
  // First "Family, Given" then "Given Family" for the rest. Uses
  // "et al." for 4+ authors on the shortened form; full names
  // spelled out on the bibliography here.
  if (authors.length === 0) return "";
  const first = flipToFamilyFirst(authors[0]);
  if (authors.length === 1) return first;
  const rest = authors.slice(1);
  return `${first}, ${rest.slice(0, -1).join(", ")}${rest.length > 1 ? "," : ""} and ${rest[rest.length - 1]}`;
}

function renderAuthorsFootnote(authors: string[]): string {
  // Chicago footnote form: first author "Given Family", then "and X, Y".
  if (authors.length === 0) return "";
  if (authors.length === 1) return authors[0];
  if (authors.length === 2) return authors.join(" and ");
  if (authors.length === 3) return `${authors[0]}, ${authors[1]}, and ${authors[2]}`;
  return `${authors[0]} et al.`;
}

function authorFamilyInitials(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length === 0) return full;
  const family = parts[parts.length - 1];
  const given = parts.slice(0, -1);
  const initials = given.map((g) => `${g[0]?.toUpperCase() ?? ""}.`).join(" ");
  return initials ? `${family}, ${initials}` : family;
}

function authorInitialsFamily(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length === 0) return full;
  const family = parts[parts.length - 1];
  const given = parts.slice(0, -1);
  const initials = given.map((g) => `${g[0]?.toUpperCase() ?? ""}.`).join(" ");
  return initials ? `${initials} ${family}` : family;
}

function flipToFamilyFirst(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return full;
  const family = parts[parts.length - 1];
  const given = parts.slice(0, -1).join(" ");
  return `${family}, ${given}`;
}
