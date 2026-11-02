import {personalizationDraftSchema} from "@somverba/shared/personalization";
import type {z} from "zod";

type Draft = z.infer<typeof personalizationDraftSchema>;
const key = (userId: string, editing: boolean) => `somverba:personalization:v1:${encodeURIComponent(userId)}:${editing ? "edit" : "setup"}`;
export function readPersonalizationDraft(userId: string, editing: boolean): Draft | null {
  try {return personalizationDraftSchema.parse(JSON.parse(sessionStorage.getItem(key(userId, editing)) ?? "null"));}
  catch {return null;}
}
export function savePersonalizationDraft(userId: string, editing: boolean, draft: Draft): boolean {
  try {sessionStorage.setItem(key(userId, editing), JSON.stringify(draft)); return true;}
  catch {return false;}
}
export function clearPersonalizationDraft(userId: string, editing: boolean) {
  try {sessionStorage.removeItem(key(userId, editing));} catch { /* Browser storage is optional. */ }
}
