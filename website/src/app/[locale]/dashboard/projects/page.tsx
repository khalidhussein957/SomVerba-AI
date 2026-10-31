"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/project-api";
import { useMutation, useQuery } from "@/lib/postgres/project-api";
import {
  Archive,
  ArchiveRestore,
  Copy,
  FolderKanban,
  Loader2,
  Plus,
} from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {useRouter} from "@/i18n/navigation";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUIStore } from "@/stores/ui";
import { cn, errorMessage } from "@/lib/utils";

export default function ProjectsPage() {
  const ui = useUiText();

  const activeWorkspaceId = useUIStore((s) => s.activeWorkspaceId);
  const workspaces = useQuery(api.workspaces.listMine);
  const workspaceId =
    activeWorkspaceId ??
    workspaces?.find((w) => w.personal)?._id ??
    workspaces?.[0]?._id ??
    null;

  useEffect(()=>{if(window.location.hash==="#new-project")document.getElementById("new-project")?.focus();},[workspaceId]);
  const [showArchived, setShowArchived] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [guided, setGuided] = useState(true);
  const [chapters, setChapters] = useState<5 | 7>(5);
  const [rules, setRules] = useState("");

  const projects = useQuery(
    api.academicProjects.listForWorkspace,
    workspaceId
      ? { workspaceId, includeArchived: showArchived }
      : "skip",
  );
  const create = useMutation(api.academicProjects.create);
  const archive = useMutation(api.academicProjects.archive);
  const duplicate = useMutation(api.academicProjects.duplicate);
  const router = useRouter();

  const onCreate = async () => {
    if (!workspaceId) {
      toast.error("Pick a workspace first.");
      return;
    }
    const title = newName.trim();
    if (title.length === 0) {
      toast.error("Give the project a title.");
      return;
    }
    setCreating(true);
    try {
      const id = await create({ workspaceId, title, defence: guided ? { chapters, rules } : undefined });
      setNewName("");
      router.push(`/dashboard/projects/${id}`);
    } catch (err) {
      toast.error(errorMessage(err, "Create failed."));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          {ui("Academic Projects")}</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {ui("Your writing projects")}</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          {ui("Each project bundles a research question, requirements, an AI-generated outline, and a drafting doc. The AI reads all of it when it helps you write.")}</p>
      </header>

      {workspaceId === null ? (
        <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
          {ui("Pick a workspace in the sidebar first.")}</div>
      ) : (
        <>
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="mb-4 space-y-3">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={guided} onChange={e => setGuided(e.target.checked)} />{ui(" Guided defence book")}</label>
              {guided && <>
                <label className="block text-sm">{ui("Chapter structure")}<select className="ms-3 rounded border border-border bg-background p-2" value={chapters} onChange={e => setChapters(Number(e.target.value) as 5 | 7)}>
                    <option value={5}>{ui("5 chapters")}</option><option value={7}>{ui("7 chapters")}</option>
                  </select>
                </label>
                <label className="block text-sm">{ui("University rules and supervisor requirements")}<textarea className="mt-1 w-full rounded border border-border bg-background p-3" rows={4} maxLength={16000} value={rules} onChange={e => setRules(e.target.value)} placeholder={ui("Paste the required chapters, formatting, citation style, and any instructions you have.")} />
                </label>
                <p className="text-xs text-muted-foreground">{ui("Start with a title and your rules. Review the proposed structure and research plan before drafting. You can change chapter titles to match your university.")}</p>
              </>}
            </div>
            <div className="flex gap-2">
              <Input
                id="new-project" value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={ui("New project title…")}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void onCreate();
                }}
              />
              <Button
                onClick={() => void onCreate()}
                disabled={creating || newName.trim().length === 0 || (guided && !rules.trim())}
              >
                {creating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
                {ui("Create")}</Button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {projects === undefined
                ? ui("Loading…")
                : `${projects.length} project${projects.length === 1 ? "" : "s"}`}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              {ui("Show archived")}</label>
          </div>

          {projects === undefined && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />{ui(" Loading projects…")}</div>
          )}

          {projects && projects.length === 0 && (
            <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-10 text-center">
              <FolderKanban className="mx-auto size-8 text-primary" />
              <p className="mt-4 font-semibold">{ui("No projects yet")}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {ui("Create your first project above.")}</p>
            </div>
          )}

          {projects && projects.length > 0 && (
            <ul className="grid gap-3">
              {projects.map((p) => (
                <li
                  key={p._id}
                  className={cn(
                    "flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-4",
                    p.status === "archived" && "opacity-60",
                  )}
                >
                  <Link
                    href={`/dashboard/projects/${p._id}`}
                    className="min-w-0 flex-1"
                  >
                    <p className="truncate text-sm font-medium text-foreground">
                      {p.title}
                    </p>
                    <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                      {p.status}
                      {p.documentType && ` · ${p.documentType}`}
                      {p.academicLevel && ` · ${p.academicLevel}`}
                      {p.targetWordCount &&
                        ` · target ${p.targetWordCount.toLocaleString()} words`}
                    </p>
                    {p.researchTopic && (
                      <p className="mt-2 line-clamp-2 text-xs text-secondary-foreground">
                        {p.researchTopic}
                      </p>
                    )}
                  </Link>
                  <div className="flex flex-col gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={
                        p.status === "archived" ? ui("Unarchive") : ui("Archive")
                      }
                      onClick={async () => {
                        try {
                          await archive({
                            projectId: p._id,
                            archived: p.status !== "archived",
                          });
                          toast.success(
                            p.status === "archived"
                              ? "Unarchived."
                              : "Archived.",
                          );
                        } catch (err) {
                          toast.error(
                            errorMessage(err, "Failed."),
                          );
                        }
                      }}
                    >
                      {p.status === "archived" ? (
                        <ArchiveRestore className="size-4" />
                      ) : (
                        <Archive className="size-4" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={ui("Duplicate")}
                      onClick={async () => {
                        try {
                          const newId = await duplicate({ projectId: p._id });
                          toast.success("Duplicated.");
                          router.push(`/dashboard/projects/${newId}`);
                        } catch (err) {
                          toast.error(
                            errorMessage(err, "Failed."),
                          );
                        }
                      }}
                    >
                      <Copy className="size-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
