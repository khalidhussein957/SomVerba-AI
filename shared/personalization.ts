import {z} from "zod";

export const PERSONALIZATION_ROLES = [
  {value: "student", label: "Student"}, {value: "researcher", label: "Researcher"},
  {value: "lecturer", label: "Lecturer"}, {value: "professional", label: "Professional"}, {value: "other", label: "Other"},
] as const;
export const PERSONALIZATION_WORK = [
  {value: "assignment", label: "Assignment"}, {value: "research-paper", label: "Research paper"},
  {value: "thesis", label: "Thesis"}, {value: "proposal", label: "Proposal"}, {value: "other", label: "Other"},
] as const;
export const PERSONALIZATION_HELP = [
  {value: "papers", label: "Finding papers"}, {value: "outline", label: "Outlining"},
  {value: "writing", label: "Writing"}, {value: "language", label: "Improving language"}, {value: "citations", label: "Citations"},
] as const;
export const PERSONALIZATION_LANGUAGES = [
  {value: "en", label: "English"}, {value: "so", label: "Soomaali"}, {value: "both", label: "Both"},
] as const;
export const personalizationFields = {
  primaryWork: z.enum(["assignment", "research-paper", "thesis", "proposal", "other"]).nullable().optional(),
  helpWith: z.array(z.enum(["papers", "outline", "writing", "language", "citations"])).max(5).refine(values => new Set(values).size === values.length, "Choose each option once").nullable().optional(),
  writingLanguage: z.enum(["en", "so", "both"]).nullable().optional(),
  onboardingStatus: z.enum(["pending", "completed", "skipped"]).optional(),
};
export type Personalization = {
  role?: string | null;
  primaryWork?: z.infer<typeof personalizationFields.primaryWork>;
  helpWith?: z.infer<typeof personalizationFields.helpWith>;
  writingLanguage?: z.infer<typeof personalizationFields.writingLanguage>;
  onboardingStatus?: "pending" | "completed" | "skipped";
};

export function personalizedPrompts(profile?: Personalization | null): string[] {
  const outline = profile?.primaryWork === "thesis" ? "Help me outline a thesis" : profile?.primaryWork === "proposal" ? "Help me outline a research proposal" : "Help me outline a research paper";
  const prompts: Record<string, string> = {papers: "Help me develop a research question", outline, writing: "Help me start my first draft", language: "Improve the clarity of my paragraph", citations: "Help me identify claims that need citations"};
  return [...new Set([...(profile?.helpWith ?? []).map(key => prompts[key]), outline, prompts.language, prompts.papers])].slice(0, 3);
}

export function personalizationDestination(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f]/.test(value)) return "/dashboard";
  try {
    const url = new URL(value, "https://somverba.invalid");
    if (url.origin === "https://somverba.invalid" && /^\/(dashboard|admin|extension)(\/|$)/.test(url.pathname)) return url.pathname + url.search + url.hash;
  } catch { /* Invalid destinations fall back to the workspace. */ }
  return "/dashboard";
}

export const WRITING_LANGUAGE_GUIDANCE = {en: "Prefer English for writing assistance unless the user asks for another language.", so: "Prefer Soomaali for writing assistance unless the user asks for another language.", both: "For writing assistance, match the language of the user’s text or request; they write in English and Soomaali."} as const;

export const personalizationDraftSchema = z.object({step: z.number().int().min(0).max(3), answers: z.object({role: z.string().max(80).nullable().optional(), ...personalizationFields}).omit({onboardingStatus: true}).strict()}).strict();
