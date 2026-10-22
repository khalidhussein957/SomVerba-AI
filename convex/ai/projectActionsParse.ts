/**
 * Pure JSON parsers for the AI project actions, extracted so they
 * can be unit-tested without pulling in the "use node" module they
 * originally lived in. Every parser strips optional ```json fences
 * before decoding, throws on JSON.parse failure so the action's
 * error handler runs, and clamps numeric fields to sane ranges.
 */

function stripFences(raw: string): string {
  return raw
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

export function parseOutlineJson(raw: string): {
  title: string;
  objective?: string;
  targetWordCount?: number;
}[] {
  let parsed: { sections?: unknown };
  try {
    parsed = JSON.parse(stripFences(raw)) as { sections?: unknown };
  } catch {
    throw new Error("Model returned invalid JSON for outline");
  }
  if (!Array.isArray(parsed.sections)) return [];
  return parsed.sections
    .filter(
      (s): s is Record<string, unknown> => typeof s === "object" && s !== null,
    )
    .map((s) => ({
      title: String(s.title ?? "").trim() || "Untitled section",
      objective:
        typeof s.objective === "string" && s.objective.trim().length > 0
          ? s.objective.trim()
          : undefined,
      targetWordCount:
        typeof s.targetWordCount === "number"
          ? Math.max(0, Math.round(s.targetWordCount))
          : undefined,
    }));
}

type Evidence = {
  role: "supporting" | "conflicting" | "gap" | "context" | "unrelated";
  confidence: number;
  quote: string;
  notes: string;
};

export function parseEvidenceJson(raw: string): Evidence {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stripFences(raw)) as Record<string, unknown>;
  } catch {
    throw new Error("Model returned invalid JSON for evidence");
  }
  return cleanEvidence(parsed);
}

/** claim.evidence.v1: one verdict per numbered source (1-based). */
export function parseClaimEvidenceJson(
  raw: string,
): (Evidence & { source: number })[] {
  let parsed: { results?: unknown };
  try {
    parsed = JSON.parse(stripFences(raw)) as { results?: unknown };
  } catch {
    throw new Error("Model returned invalid JSON for evidence");
  }
  if (!Array.isArray(parsed.results)) return [];
  return parsed.results
    .filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
    .map((r) => ({ source: Number(r.source), ...cleanEvidence(r) }))
    .filter((r) => Number.isInteger(r.source));
}

/** claim.detect.v1: the suggested claim sentences. */
export function parseDetectedClaims(raw: string): string[] {
  let parsed: { claims?: unknown };
  try {
    parsed = JSON.parse(stripFences(raw)) as { claims?: unknown };
  } catch {
    throw new Error("Model returned invalid JSON for claims");
  }
  return Array.isArray(parsed.claims)
    ? parsed.claims.filter((c): c is string => typeof c === "string")
    : [];
}

/** writing.aiPatterns.v1: flagged passages with a reason each. */
export function parseAiCheck(raw: string): { text: string; reason: string }[] {
  let parsed: { passages?: unknown };
  try {
    parsed = JSON.parse(stripFences(raw)) as { passages?: unknown };
  } catch {
    throw new Error("Model returned invalid JSON for passages");
  }
  return Array.isArray(parsed.passages)
    ? parsed.passages.filter(
        (p): p is { text: string; reason: string } =>
          typeof p?.text === "string" && typeof p?.reason === "string",
      )
    : [];
}

function cleanEvidence(parsed: Record<string, unknown>): Evidence {
  const role = String(parsed.role ?? "unrelated");
  const validRoles = new Set([
    "supporting",
    "conflicting",
    "gap",
    "context",
    "unrelated",
  ]);
  const cleanRole = (validRoles.has(role) ? role : "unrelated") as
    | "supporting"
    | "conflicting"
    | "gap"
    | "context"
    | "unrelated";
  return {
    role: cleanRole,
    confidence:
      typeof parsed.confidence === "number"
        ? Math.max(0, Math.min(1, parsed.confidence))
        : 0.5,
    quote: String(parsed.quote ?? "").slice(0, 300),
    notes: String(parsed.notes ?? ""),
  };
}

export function parseReviewJson(raw: string): {
  overallScore: number;
  summary: string;
  dimensions: {
    dimension: string;
    score: number;
    findings: string[];
    suggestions: string[];
  }[];
} {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stripFences(raw)) as Record<string, unknown>;
  } catch {
    throw new Error("Model returned invalid JSON for review");
  }
  const dimensionsRaw = Array.isArray(parsed.dimensions)
    ? (parsed.dimensions as Record<string, unknown>[])
    : [];
  const dimensions = dimensionsRaw.map((d) => ({
    dimension: String(d.dimension ?? "unknown"),
    score:
      typeof d.score === "number" ? Math.max(0, Math.min(10, d.score)) : 0,
    findings: Array.isArray(d.findings)
      ? d.findings.map((f) => String(f))
      : [],
    suggestions: Array.isArray(d.suggestions)
      ? d.suggestions.map((s) => String(s))
      : [],
  }));
  return {
    overallScore:
      typeof parsed.overallScore === "number"
        ? Math.max(0, Math.min(10, parsed.overallScore))
        : dimensions.reduce((a, d) => a + d.score, 0) /
          Math.max(1, dimensions.length),
    summary: String(parsed.summary ?? ""),
    dimensions,
  };
}

export function parseProposalJson(raw: string): {
  objectives: string[]; questions: string[]; methodology: string; assumptions: string[]; nextSteps: string[];
} {
  const value: unknown = JSON.parse(stripFences(raw));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid proposal response");
  const p = value as Record<string, unknown>;
  const list = (key: string, min: number) => {
    const items = p[key];
    if (!Array.isArray(items) || items.length < min || items.length > 10 ||
      items.some(x => typeof x !== "string" || !x.trim() || x.length > 1000)) throw new Error(`Invalid proposal ${key}`);
    return (items as string[]).map(x => x.replace(/\s+/g, " ").trim());
  };
  const objectives = list("objectives", 1), questions = list("questions", 1);
  if (objectives.length !== questions.length) throw new Error("Each objective needs a matching research question");
  if (typeof p.methodology !== "string" || !p.methodology.trim() || p.methodology.length > 8000) throw new Error("Invalid proposal methodology");
  return { objectives, questions, methodology: p.methodology.trim(), assumptions: list("assumptions", 0), nextSteps: list("nextSteps", 1) };
}
