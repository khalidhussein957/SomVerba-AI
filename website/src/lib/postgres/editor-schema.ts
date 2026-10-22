import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

// The migration workspace uses this schema on both sides of the step protocol.
// Existing rich documents are not imported until all their extensions are mapped.
export const postgresEditorExtensions = [StarterKit];
export const postgresEditorSchema = getSchema(postgresEditorExtensions);
