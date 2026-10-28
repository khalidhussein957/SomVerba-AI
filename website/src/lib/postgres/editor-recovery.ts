import { z } from "zod";
import { postgresEditorSchema } from "./editor-schema";
import { Step } from "@tiptap/pm/transform";
import type { DocumentSnapshot } from "./contracts";
import { validateEditorTables } from './table-validation';

const recoverySchema = z.object({ clientId: z.string().uuid(), version: z.number().int().min(0),
  content: z.record(z.string(), z.unknown()), steps: z.array(z.record(z.string(), z.unknown())) });
export type EditorRecovery = z.infer<typeof recoverySchema>;
export function readEditorRecovery(raw: string | null): EditorRecovery | null {
  // localStorage already bounds persisted bytes. Do not reject records written
  // by this editor merely because an offline session accumulated many steps.
  if (!raw) return null;
  try {
    const value = recoverySchema.parse(JSON.parse(raw));
    let doc = postgresEditorSchema.nodeFromJSON(value.content);
    doc.check();
    validateEditorTables(doc);
    for (const json of value.steps) {
      const result = Step.fromJSON(postgresEditorSchema, json).apply(doc);
      if (!result.doc || result.failed) return null;
      doc = result.doc;
    }
    doc.check();
    validateEditorTables(doc);
    return value;
  } catch { return null; }
}
export function freshEditor(snapshot: DocumentSnapshot): EditorRecovery {
  return { ...snapshot, clientId: crypto.randomUUID(), steps: [] };
}
