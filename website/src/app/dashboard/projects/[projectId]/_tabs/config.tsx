"use client";

import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import { useMutation } from "@/lib/postgres/project-api";
import { Loader2, Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/utils";

type AcademicLevel =
  | "high-school"
  | "undergrad"
  | "masters"
  | "phd"
  | "professional";

type Project = {
  _id: Id<"academicProjects">;
  title: string;
  role?: string;
  academicLevel?: AcademicLevel;
  fieldOfStudy?: string;
  specialization?: string;
  researchInterests?: string[];
  researchTopic?: string;
  researchQuestions?: string[];
  researchObjectives?: string[];
  researchHypothesis?: string;
  methodology?: string;
  documentType?: string;
  targetWordCount?: number;
  requiredSourceCount?: number;
  sourceQualityNotes?: string;
  requiredSections?: string[];
  universityGuidelines?: string;
  supervisorInstructions?: string;
  customInstructions?: string;
};

/**
 * Config editor. Every field goes through one PATCH-style
 * mutation. Multi-line arrays (questions/objectives/sections) get
 * a textarea; the client splits on newlines before saving.
 */
export function ConfigTab({ project }: { project: Project }) {
  const update = useMutation(api.academicProjects.update);

  return (
    <ConfigForm
      key={project._id}
      initial={project}
      onSave={async (patch) => {
        try {
          await update({ projectId: project._id, patch });
          toast.success("Saved.");
        } catch (err) {
          toast.error(errorMessage(err, "Save failed."));
        }
      }}
    />
  );
}

function ConfigForm({
  initial,
  onSave,
}: {
  initial: Project;
  onSave: (
    patch: Record<
      string,
      string | number | string[] | AcademicLevel | null | undefined
    >,
  ) => Promise<void>;
}) {
  const [title, setTitle] = useState(initial.title);
  const [role, setRole] = useState(initial.role ?? "");
  const [academicLevel, setAcademicLevel] = useState<AcademicLevel | "">(
    initial.academicLevel ?? "",
  );
  const [fieldOfStudy, setFieldOfStudy] = useState(initial.fieldOfStudy ?? "");
  const [specialization, setSpecialization] = useState(
    initial.specialization ?? "",
  );
  const [interests, setInterests] = useState(
    (initial.researchInterests ?? []).join(", "),
  );
  const [researchTopic, setResearchTopic] = useState(
    initial.researchTopic ?? "",
  );
  const [researchQuestions, setResearchQuestions] = useState(
    (initial.researchQuestions ?? []).join("\n"),
  );
  const [researchObjectives, setResearchObjectives] = useState(
    (initial.researchObjectives ?? []).join("\n"),
  );
  const [hypothesis, setHypothesis] = useState(
    initial.researchHypothesis ?? "",
  );
  const [methodology, setMethodology] = useState(initial.methodology ?? "");
  const [documentType, setDocumentType] = useState(initial.documentType ?? "");
  const [targetWordCount, setTargetWordCount] = useState(
    initial.targetWordCount?.toString() ?? "",
  );
  const [requiredSourceCount, setRequiredSourceCount] = useState(
    initial.requiredSourceCount?.toString() ?? "",
  );
  const [sourceQualityNotes, setSourceQualityNotes] = useState(
    initial.sourceQualityNotes ?? "",
  );
  const [requiredSections, setRequiredSections] = useState(
    (initial.requiredSections ?? []).join("\n"),
  );
  const [universityGuidelines, setUniversityGuidelines] = useState(
    initial.universityGuidelines ?? "",
  );
  const [supervisorInstructions, setSupervisorInstructions] = useState(
    initial.supervisorInstructions ?? "",
  );
  const [customInstructions, setCustomInstructions] = useState(
    initial.customInstructions ?? "",
  );
  const [saving, setSaving] = useState(false);

  const splitLines = (s: string): string[] =>
    s
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

  const parseNum = (s: string): number | null | undefined => {
    const trimmed = s.trim();
    if (trimmed.length === 0) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };

  const onSubmit = async () => {
    setSaving(true);
    try {
      await onSave({
        title: title.trim() || "Untitled project",
        role: role.trim() || null,
        academicLevel: academicLevel || null,
        fieldOfStudy: fieldOfStudy.trim() || null,
        specialization: specialization.trim() || null,
        researchInterests: splitCsv(interests),
        researchTopic: researchTopic.trim() || null,
        researchQuestions: splitLines(researchQuestions),
        researchObjectives: splitLines(researchObjectives),
        researchHypothesis: hypothesis.trim() || null,
        methodology: methodology.trim() || null,
        documentType: documentType.trim() || null,
        targetWordCount: parseNum(targetWordCount) ?? undefined,
        requiredSourceCount: parseNum(requiredSourceCount) ?? undefined,
        sourceQualityNotes: sourceQualityNotes.trim() || null,
        requiredSections: splitLines(requiredSections),
        universityGuidelines: universityGuidelines.trim() || null,
        supervisorInstructions: supervisorInstructions.trim() || null,
        customInstructions: customInstructions.trim() || null,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-6">
      <Section title="Basic">
        <TextField label="Title" value={title} onChange={setTitle} />
        <TextField
          label="Document type"
          value={documentType}
          onChange={setDocumentType}
          placeholder="Essay, thesis, dissertation, paper…"
        />
      </Section>

      <Section title="Who you are">
        <TextField
          label="Your role"
          value={role}
          onChange={setRole}
          placeholder="Graduate student, Research assistant…"
        />
        <div className="grid gap-1.5">
          <Label htmlFor="level">Academic level</Label>
          <select
            id="level"
            value={academicLevel}
            onChange={(e) =>
              setAcademicLevel(e.target.value as AcademicLevel | "")
            }
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">Not set</option>
            <option value="high-school">High school</option>
            <option value="undergrad">Undergraduate</option>
            <option value="masters">Master&apos;s</option>
            <option value="phd">PhD</option>
            <option value="professional">Professional</option>
          </select>
        </div>
        <TextField
          label="Field of study"
          value={fieldOfStudy}
          onChange={setFieldOfStudy}
        />
        <TextField
          label="Specialization"
          value={specialization}
          onChange={setSpecialization}
        />
        <TextField
          label="Research interests"
          value={interests}
          onChange={setInterests}
          placeholder="comma-separated, e.g. climate policy, decision theory"
          full
        />
      </Section>

      <Section title="Research design">
        <TextArea
          label="Research topic"
          value={researchTopic}
          onChange={setResearchTopic}
        />
        <TextArea
          label="Research questions (one per line)"
          value={researchQuestions}
          onChange={setResearchQuestions}
          rows={4}
        />
        <TextArea
          label="Objectives (one per line)"
          value={researchObjectives}
          onChange={setResearchObjectives}
          rows={4}
        />
        <TextArea
          label="Hypothesis"
          value={hypothesis}
          onChange={setHypothesis}
        />
        <TextArea
          label="Methodology"
          value={methodology}
          onChange={setMethodology}
        />
      </Section>

      <Section title="Requirements">
        <TextField
          label="Target word count"
          value={targetWordCount}
          onChange={setTargetWordCount}
          placeholder="e.g. 6000"
        />
        <TextField
          label="Required source count"
          value={requiredSourceCount}
          onChange={setRequiredSourceCount}
          placeholder="e.g. 25"
        />
        <TextArea
          label="Source quality notes"
          value={sourceQualityNotes}
          onChange={setSourceQualityNotes}
          placeholder="e.g. peer-reviewed only; primary sources preferred"
        />
        <TextArea
          label="Required sections (one per line)"
          value={requiredSections}
          onChange={setRequiredSections}
          rows={5}
          placeholder="Abstract\nIntroduction\nLiterature review\nMethodology\nResults\nDiscussion\nConclusion"
        />
      </Section>

      <Section title="Guidelines">
        <TextArea
          label="University guidelines"
          value={universityGuidelines}
          onChange={setUniversityGuidelines}
        />
        <TextArea
          label="Supervisor instructions"
          value={supervisorInstructions}
          onChange={setSupervisorInstructions}
        />
        <TextArea
          label="Custom AI instructions"
          value={customInstructions}
          onChange={setCustomInstructions}
          placeholder="Free-form guidance for the AI when it drafts this project."
        />
      </Section>

      <div>
        <Button onClick={() => void onSubmit()} disabled={saving}>
          {saving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Save className="size-4" />
          )}
          Save config
        </Button>
      </div>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">
        {title}
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  full,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  full?: boolean;
}) {
  return (
    <div className={full ? "grid gap-1.5 sm:col-span-2" : "grid gap-1.5"}>
      <Label>{label}</Label>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

function TextArea({
  label,
  value,
  onChange,
  placeholder,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  return (
    <div className="grid gap-1.5 sm:col-span-2">
      <Label>{label}</Label>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        className="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
      />
    </div>
  );
}

function splitCsv(s: string): string[] {
  return s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}
