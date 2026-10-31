"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import { useAction, useMutation, useQuery } from "@/lib/postgres/project-api";
import {
  BookOpen,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Files,
  Loader2,
  Settings,
  Sparkles,
  Trash2,
} from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {useRouter} from "@/i18n/navigation";

import { use, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn, errorMessage } from "@/lib/utils";
import { ConfigTab } from "./_tabs/config";
import { DocumentsTab } from "./_tabs/documents";
import { OutlineTab } from "./_tabs/outline";
import { EvidenceTab } from "./_tabs/evidence";
import { DefenceGuide } from "./_tabs/defence-guide";
import { ReviewTab } from "./_tabs/review";

type Tab = "overview" | "documents" | "config" | "outline" | "evidence" | "review";

export default function ProjectDetailPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const ui = useUiText();

  const { projectId } = use(params) as { projectId: Id<"academicProjects"> };
  const project = useQuery(api.academicProjects.get, { projectId });
  const progress = useQuery(api.academicProjects.progress, { projectId });
  const remove = useMutation(api.academicProjects.remove);
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (project === undefined) {
    return (
      <div className="mx-auto max-w-5xl">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />{ui(" Loading project…")}</div>
      </div>
    );
  }
  if (project === null) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-8 text-center">
        <p className="font-semibold">{ui("Project not found")}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {ui("It may have been deleted or belongs to another workspace.")}</p>
        <Link
          href="/dashboard/projects"
          className="mt-6 inline-flex text-sm font-semibold text-primary hover:underline"
        >
          {ui("← Back to projects")}</Link>
      </div>
    );
  }

  const onConfirmDelete = async () => {
    try {
      await remove({ projectId });
      router.replace("/dashboard/projects");
    } catch (err) {
      toast.error(errorMessage(err, "Delete failed."));
    }
  };

  const tabs: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "overview", label: "Overview", icon: Sparkles },
    { id: "documents", label: "Documents", icon: Files },
    { id: "config", label: "Config", icon: Settings },
    { id: "outline", label: "Outline", icon: FileText },
    { id: "evidence", label: "Evidence", icon: BookOpen },
    { id: "review", label: "Review", icon: ClipboardCheck },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/dashboard/projects"
            className="text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            {ui("← All projects")}</Link>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            {project.title}
          </h1>
          <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            {project.status}
            {project.documentType && ` · ${project.documentType}`}
            {project.academicLevel && ` · ${project.academicLevel}`}
          </p>
        </div>
        <div className="flex gap-2">
          {project.documentId && (
            <Button
              variant="outline"
              size="sm"
              render={
                <Link
                  href={`/dashboard/documents/${project.documentId}`}
                />
              }
            >
              <ExternalLink className="size-4" />{ui(" Open editor")}</Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setConfirmingDelete(true)}
          >
            <Trash2 className="size-4" />{ui(" Delete")}</Button>
        </div>
      </div>

      <nav className="flex flex-wrap gap-1 border-b border-border pb-2">
        {tabs.filter(t => !project.defence || !["outline", "review"].includes(t.id)).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition",
              tab === t.id
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <t.icon className="size-3.5" />
            {project.defence && t.id === "overview" ? ui("Defence guide") : t.label}
          </button>
        ))}
      </nav>

      {tab === "overview" && (
        project.defence ? <DefenceGuide projectId={projectId} /> : <OverviewPanel project={project} progress={progress} />
      )}
      {tab === "documents" && (
        <DocumentsTab projectId={projectId} mainDocumentId={project.documentId} />
      )}
      {tab === "config" && <ConfigTab project={project} />}
      {tab === "outline" && <OutlineTab projectId={projectId} />}
      {tab === "evidence" && (
        <EvidenceTab
          projectId={projectId}
          workspaceId={project.workspaceId}
        />
      )}
      {tab === "review" && <ReviewTab projectId={projectId} />}

      {confirmingDelete && (
        <DeleteConfirmDialog
          expectedTitle={project.title}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={onConfirmDelete}
        />
      )}
    </div>
  );
}

function DeleteConfirmDialog({
  expectedTitle,
  onCancel,
  onConfirm,
}: {
  expectedTitle: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const ui = useUiText();

  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const matches = typed.trim() === expectedTitle.trim();
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-project-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl">
        <p id="delete-project-title" className="text-lg font-semibold">
          {ui("Delete project?")}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {ui("Every outline section, evidence row, review, and the companion document will be permanently removed. This cannot be undone.")}</p>
        <p className="mt-4 text-xs font-semibold text-foreground">
          {ui("Type the project title")}{" "}
          <span className="rounded bg-muted px-1 py-0.5 font-mono">
            {expectedTitle}
          </span>{" "}
          {ui("to confirm:")}</p>
        <Input
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className="mt-2"
          placeholder={expectedTitle}
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            {ui("Cancel")}</Button>
          <Button
            variant="destructive"
            disabled={!matches || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {ui("Delete")}</Button>
        </div>
      </div>
    </div>
  );
}

function OverviewPanel({
  project,
  progress,
}: {
  project: {
    _id: Id<"academicProjects">;
    title: string;
    status: string;
    researchTopic?: string;
    researchQuestions?: string[];
    targetWordCount?: number;
    requiredSourceCount?: number;
  };
  progress:
    | {
        totalSections: number;
        draftedSections: number;
        reviewedSections: number;
        totalWords: number;
        targetWordCount?: number;
        sourceCount: number;
        requiredSourceCount?: number;
      }
    | null
    | undefined;
}) {
  const ui = useUiText();

  const generateOutline = useAction(api.ai.projectActions.generateOutline);
  const [outlining, setOutlining] = useState(false);

  const onGenerateOutline = async () => {
    setOutlining(true);
    try {
      const res = await generateOutline({ projectId: project._id });
      toast.success(`Generated ${res.sectionCount} sections.`);
    } catch (err) {
      toast.error(errorMessage(err, "Generation failed."));
    } finally {
      setOutlining(false);
    }
  };

  const p = progress ?? null;
  const cards = [
    {
      label: "Sections",
      value:
        p === null
          ? "—"
          : `${p.draftedSections} / ${p.totalSections}`,
      hint: p ? `${p.reviewedSections} reviewed` : "",
    },
    {
      label: "Words",
      value:
        p === null
          ? "—"
          : p.targetWordCount
            ? `${p.totalWords} / ${p.targetWordCount}`
            : p.totalWords.toString(),
    },
    {
      label: "Sources",
      value:
        p === null
          ? "—"
          : p.requiredSourceCount
            ? `${p.sourceCount} / ${p.requiredSourceCount}`
            : p.sourceCount.toString(),
    },
  ];

  return (
    <section className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {cards.map((c) => (
          <div
            key={c.label}
            className="rounded-2xl border border-border bg-card p-4"
          >
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {c.label}
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight">
              {c.value}
            </p>
            {c.hint && (
              <p className="mt-1 text-[10px] text-muted-foreground">
                {c.hint}
              </p>
            )}
          </div>
        ))}
      </div>

      {project.researchTopic && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("Research topic")}</p>
          <p className="mt-2 text-sm text-foreground">
            {project.researchTopic}
          </p>
        </div>
      )}
      {project.researchQuestions && project.researchQuestions.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("Research questions")}</p>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-foreground">
            {project.researchQuestions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ol>
        </div>
      )}

      <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
        <p className="text-sm font-semibold">{ui("Ready to generate an outline?")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {ui("Runs the AI planner over your project config and produces a hierarchical section list you can edit. Overwrites any existing outline.")}</p>
        <Button
          className="mt-4"
          onClick={() => void onGenerateOutline()}
          disabled={outlining}
        >
          {outlining ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Sparkles className="size-4" />
          )}
          {outlining ? ui("Generating…") : ui("Generate outline")}
        </Button>
      </div>
    </section>
  );
}
