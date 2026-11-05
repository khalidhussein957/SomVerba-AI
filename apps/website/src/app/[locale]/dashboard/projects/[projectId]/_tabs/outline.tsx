"use client";
import {confirmAction} from "@/lib/app-dialogs";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import { useAction, useMutation, useQuery } from "@/lib/postgres/project-api";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn, errorMessage } from "@/lib/utils";

// Display-only labels; the ellipsis on `drafting` is UX
// affordance, not a status literal (server enum uses "drafting").
const STATUS_LABEL: Record<
  "outline" | "drafting" | "drafted" | "reviewed",
  string
> = {
  outline: "outline",
  drafting: "drafting…",
  drafted: "drafted",
  reviewed: "reviewed",
};

export function OutlineTab({
  projectId,
}: {
  projectId: Id<"academicProjects">;
}) {
  const ui = useUiText();

  const sections = useQuery(api.outlines.list, { projectId });
  const create = useMutation(api.outlines.create);
  const remove = useMutation(api.outlines.remove);
  const reorder = useMutation(api.outlines.reorder);
  const generateOutline = useAction(api.ai.projectActions.generateOutline);

  const [newTitle, setNewTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const [generating, setGenerating] = useState(false);

  const onAdd = async () => {
    const title = newTitle.trim();
    if (title.length === 0) return;
    setAdding(true);
    try {
      await create({ projectId, title });
      setNewTitle("");
    } catch (err) {
      toast.error(errorMessage(err, "Failed."));
    } finally {
      setAdding(false);
    }
  };

  const onMove = async (index: number, delta: -1 | 1) => {
    if (!sections) return;
    const roots = sections.filter((s) => s.parentId === undefined);
    roots.sort((a, b) => a.order - b.order);
    const target = index + delta;
    if (target < 0 || target >= roots.length) return;
    const swapped = [...roots];
    [swapped[index], swapped[target]] = [swapped[target], swapped[index]];
    try {
      await reorder({
        projectId,
        parentId: undefined,
        orderedIds: swapped.map((s) => s._id),
      });
    } catch (err) {
      toast.error(errorMessage(err, "Reorder failed."));
    }
  };

  const onGenerate = async () => {
    if (
      sections &&
      sections.length > 0 &&
      !(await confirmAction("This replaces the existing outline. Existing evidence tied to sections will be dropped. Continue?"))
    ) {
      return;
    }
    setGenerating(true);
    try {
      const res = await generateOutline({ projectId });
      toast.success(`Generated ${res.sectionCount} sections.`);
    } catch (err) {
      toast.error(errorMessage(err, "Generation failed."));
    } finally {
      setGenerating(false);
    }
  };

  const rootSections = (sections ?? [])
    .filter((s) => s.parentId === undefined)
    .sort((a, b) => a.order - b.order);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">{ui("AI outline generator")}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {ui("Uses your project config to produce a hierarchical section list. Replaces the current outline.")}</p>
          </div>
          <Button onClick={() => void onGenerate()} disabled={generating}>
            {generating ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Sparkles className="size-4" />
            )}
            {ui("Generate")}</Button>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="flex gap-2">
          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={ui("Add a section (e.g. Literature review)")}
            onKeyDown={(e) => {
              if (e.key === "Enter") void onAdd();
            }}
          />
          <Button
            onClick={() => void onAdd()}
            disabled={adding || newTitle.trim().length === 0}
          >
            {adding ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Plus className="size-4" />
            )}
            {ui("Add")}</Button>
        </div>
      </div>

      {sections === undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />{ui(" Loading outline…")}</div>
      )}

      {sections && rootSections.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
          {ui("No sections yet. Add one above or generate an outline.")}</div>
      )}

      {rootSections.length > 0 && (
        <ul className="grid gap-2">
          {rootSections.map((s, i) => (
            <SectionRow
              key={s._id}
              index={i}
              total={rootSections.length}
              section={s}
              onMove={onMove}
              onRemove={async () => {
                if (!(await confirmAction(`Delete "${s.title}"?`))) return;
                try {
                  await remove({ sectionId: s._id });
                } catch (err) {
                  toast.error(
                    errorMessage(err, "Failed."),
                  );
                }
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function SectionRow({
  index,
  total,
  section,
  onMove,
  onRemove,
}: {
  index: number;
  total: number;
  section: {
    _id: Id<"outlineSections">;
    title: string;
    objective?: string;
    targetWordCount?: number;
    generatedText?: string;
    status: "outline" | "drafting" | "drafted" | "reviewed";
  };
  onMove: (i: number, delta: -1 | 1) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const ui = useUiText();

  const draftSection = useAction(api.ai.projectActions.draftSection);
  const update = useMutation(api.outlines.update);
  const [drafting, setDrafting] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const onDraft = async () => {
    setDrafting(true);
    try {
      await update({
        sectionId: section._id,
        patch: { status: "drafting" },
      });
      const res = await draftSection({ sectionId: section._id });
      toast.success(`Drafted ~${res.words} words.`);
      setExpanded(true);
    } catch (err) {
      toast.error(errorMessage(err, "Failed."));
    } finally {
      setDrafting(false);
    }
  };

  return (
    <li className="rounded-xl border border-border bg-card">
      <div className="flex items-start gap-3 p-4">
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            aria-label={ui("Move up")}
            disabled={index === 0}
            onClick={() => void onMove(index, -1)}
            className="text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            <ChevronUp className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={ui("Move down")}
            disabled={index === total - 1}
            onClick={() => void onMove(index, 1)}
            className="text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            <ChevronDown className="size-3.5" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="min-w-0 flex-1 text-left"
        >
          <p className="text-sm font-medium">{section.title}</p>
          <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            {STATUS_LABEL[section.status]}
            {section.targetWordCount && ` · target ${section.targetWordCount} words`}
          </p>
          {section.objective && (
            <p className="mt-2 text-xs text-secondary-foreground">
              {section.objective}
            </p>
          )}
        </button>
        <div className="flex flex-col gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void onDraft()}
            disabled={drafting}
          >
            {drafting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            {ui("Draft")}</Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={ui("Delete section")}
            onClick={() => void onRemove()}
            className="text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
      {expanded && section.generatedText && (
        <div className="border-t border-border p-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("AI draft")}</p>
          <p
            className={cn(
              "mt-2 whitespace-pre-wrap text-sm text-secondary-foreground",
              "max-h-64 overflow-y-auto",
            )}
          >
            {section.generatedText}
          </p>
        </div>
      )}
    </li>
  );
}
