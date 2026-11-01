import { z } from "zod";
import type { ProposalDraftValue } from "../../../../../shared/proposal-draft";

export const integer = z.number().int().min(0).max(2147483646);
const studyType = z.enum(["empirical", "literature"]);
const textList = z.array(z.string().max(1000)).max(10);
export const draftInput = z.object({
  baseRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), context: z.string().max(4000), studyType,
  pairs: z.array(z.object({ objective: z.string().max(1000), question: z.string().max(1000) }).strict()).min(1).max(10),
  methodology: z.string().max(8000), chapterTitles: z.array(z.string().max(1000)).max(7),
  suggestion: z.object({ revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), studyType,
    inputKey: z.string().max(200000), proposal: z.object({ objectives: textList, questions: textList,
      methodology: z.string().max(8000), assumptions: textList, nextSteps: textList }).strict(),
  }).strict().optional(),
}).strict();
export const projectInput = z.object({ title: z.string().trim().min(1).max(500),
  rules: z.string().trim().min(1).max(12000), chapters: z.union([z.literal(5), z.literal(7)]) }).strict();
export const stepsInput = z.object({ version: integer, clientId: z.string().uuid(),
  requestId: z.string().uuid(), steps: z.array(z.record(z.string(), z.unknown())).min(1).max(200) }).strict();
export const cursorInput = z.object({ sessionId: z.string().uuid(), version: integer,
  anchor: integer, head: integer }).strict();
export type Project = { id: string; title: string; rules: string; chapters: 5 | 7;
  revision: number; archived: boolean; role: "admin" | "editor" | "viewer";
  draft: { version: number; value: ProposalDraftValue } | null };
export type StepBatch = z.infer<typeof stepsInput>;
export type DocumentSnapshot = { version: number; content: Record<string, unknown> };
export type DocumentChanges = { version: number; steps: Record<string, unknown>[]; clientIds: string[] };
export type DefenceState = { revision: number; confirmed_plan: ProposalDraftValue | null;
  evidence: { reportId: string; analysis: string } | null; completed: boolean;
  chapters: { position: number; title: string; content: string; approved_at: string | null; approved_by: string | null }[];
  reports: { id: string; name: string; sha256: string; created_at: string }[] };
