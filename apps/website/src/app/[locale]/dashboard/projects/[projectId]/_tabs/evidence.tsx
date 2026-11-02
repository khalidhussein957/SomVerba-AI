"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import { useAction, useMutation, useQuery } from "@/lib/postgres/project-api";
import { Loader2, Search, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn, errorMessage } from "@/lib/utils";

const ROLE_TONE: Record<
  "supporting" | "conflicting" | "gap" | "context",
  string
> = {
  supporting: "bg-primary/10 text-primary",
  conflicting: "bg-destructive/10 text-destructive",
  gap: "bg-muted text-muted-foreground",
  context: "bg-accent text-accent-foreground",
};

/**
 * Evidence tab. Two panels:
 *   - Extract: pick a source, paste a claim, run the analyzer
 *   - Existing: current evidence rows for this project with role
 *     badge + delete
 */
export function EvidenceTab({
  projectId,
  workspaceId,
}: {
  projectId: Id<"academicProjects">;
  workspaceId: Id<"workspaces">;
}) {
  const ui = useUiText();

  const sources = useQuery(api.researchSources.listForWorkspace, {
    workspaceId,
  });
  const evidence = useQuery(api.evidence.listForProject, { projectId });
  const extract = useAction(api.ai.projectActions.extractEvidence);
  const remove = useMutation(api.evidence.remove);
  const [selectedSource, setSelectedSource] = useState<
    Id<"researchSources"> | ""
  >("");
  const [claim, setClaim] = useState("");
  const [extracting, setExtracting] = useState(false);

  const onExtract = async () => {
    if (!selectedSource) {
      toast.error("Pick a source first.");
      return;
    }
    if (claim.trim().length === 0) {
      toast.error("Enter the claim you want to check.");
      return;
    }
    setExtracting(true);
    try {
      const res = await extract({
        projectId,
        sourceId: selectedSource,
        claim: claim.trim(),
      });
      if (res.role === "unrelated") {
        toast.error("Source appears unrelated to that claim.");
      } else {
        toast.success(`Recorded as ${res.role} (confidence ${(res.confidence * 100).toFixed(0)}%).`);
        setClaim("");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Extraction failed."));
    } finally {
      setExtracting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" />{ui(" Analyze a claim against a source")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {ui("The AI reads the source, weighs the claim, and files the result as supporting / conflicting / gap / context.")}</p>
        <div className="mt-4 grid gap-3">
          <select
            value={selectedSource as string}
            onChange={(e) =>
              setSelectedSource(
                e.target.value as Id<"researchSources"> | "",
              )
            }
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">{ui("Pick a research source…")}</option>
            {sources?.map((s) => (
              <option key={s._id} value={s._id}>
                {s.title}
                {s.year ? ` (${s.year})` : ""}
              </option>
            ))}
          </select>
          <Input
            value={claim}
            onChange={(e) => setClaim(e.target.value)}
            placeholder={ui("e.g. Neural networks outperform classical methods on ImageNet")}
          />
          <Button
            onClick={() => void onExtract()}
            disabled={extracting || !selectedSource}
          >
            {extracting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Search className="size-4" />
            )}
            {ui("Analyze")}</Button>
        </div>
      </div>

      <div>
        <p className="text-sm font-semibold">
          {ui("Evidence (")}{evidence === undefined ? "…" : evidence.length})
        </p>
        {evidence === undefined && (
          <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />{ui(" Loading…")}</div>
        )}
        {evidence && evidence.length === 0 && (
          <div className="mt-3 rounded-2xl border border-dashed border-border bg-muted/40 p-6 text-center text-sm text-muted-foreground">
            {ui("No evidence yet. Run an analysis above.")}</div>
        )}
        {evidence && evidence.length > 0 && (
          <ul className="mt-3 grid gap-2">
            {evidence.map((e) => {
              const source = sources?.find((s) => s._id === e.sourceId);
              return (
                <li
                  key={e._id}
                  className="rounded-xl border border-border bg-card p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 font-semibold uppercase tracking-[0.14em]",
                            ROLE_TONE[e.role],
                          )}
                        >
                          {e.role}
                        </span>
                        {e.aiConfidence !== undefined && (
                          <span className="text-muted-foreground">
                            {ui("confidence ")}{(e.aiConfidence * 100).toFixed(0)}%
                          </span>
                        )}
                        {source && (
                          <span className="truncate text-muted-foreground">
                            · {source.title}
                          </span>
                        )}
                      </div>
                      <p className="mt-2 text-sm text-foreground">
                        {e.claim}
                      </p>
                      {e.quote && (
                        <p className="mt-2 rounded-md bg-muted px-3 py-2 text-xs italic text-secondary-foreground">
                          {ui("“")}{e.quote}{ui("”")}</p>
                      )}
                      {e.notes && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          {e.notes}
                        </p>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={ui("Delete evidence")}
                      onClick={async () => {
                        try {
                          await remove({ evidenceId: e._id });
                        } catch (err) {
                          toast.error(
                            errorMessage(err, "Failed."),
                          );
                        }
                      }}
                      className="text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
