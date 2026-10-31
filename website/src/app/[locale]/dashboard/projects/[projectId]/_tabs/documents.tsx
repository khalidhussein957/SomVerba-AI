"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import { useMutation, useQuery } from "@/lib/postgres/project-api";
import { FileText, Loader2, Plus } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {useRouter} from "@/i18n/navigation";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

/**
 * The project's documents (proposal, literature review, thesis, ...).
 * Every one of them gets the project's requirements as AI context.
 */
export function DocumentsTab({
  projectId,
  mainDocumentId,
}: {
  projectId: Id<"academicProjects">;
  mainDocumentId?: Id<"documents">;
}) {
  const ui = useUiText();

  const router = useRouter();
  const docs = useQuery(api.academicProjects.listDocuments, { projectId });
  const create = useMutation(api.documents.create);
  const [creating, setCreating] = useState(false);

  const onCreate = async () => {
    setCreating(true);
    try {
      const id = await create({ projectId, title: "Untitled" });
      router.push(`/dashboard/documents/${id}`);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create the document."));
      setCreating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {ui("Proposal, chapters, presentation: every document here shares the project's research questions and requirements with the AI.")}</p>
        <Button size="sm" onClick={onCreate} disabled={creating}>
          {creating ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Plus className="size-4" />
          )}
          {ui("New document")}</Button>
      </div>
      {docs === undefined ? (
        <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {docs.map((d) => (
            <li key={d._id}>
              <Link
                href={`/dashboard/documents/${d._id}`}
                className="flex h-28 flex-col justify-between rounded-xl border border-border bg-card p-4 transition hover:border-primary/40 hover:shadow-sm"
              >
                <div className="flex items-start gap-2">
                  <FileText className="mt-0.5 size-4 shrink-0 text-primary" />
                  <p className="line-clamp-2 font-semibold text-foreground">
                    {d.title || "Untitled"}
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">
                  {d._id === mainDocumentId ? ui("Main document · ") : ""}
                  {ui("Edited ")}{new Date(d.updatedAt).toLocaleDateString()}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
