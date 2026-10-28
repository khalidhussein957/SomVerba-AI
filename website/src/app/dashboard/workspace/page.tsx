"use client";

import { api } from "@/lib/postgres/workspace-api";
import {useOperationMutation as useMutation,useOperationQuery as useQuery} from "@/lib/postgres/operations";
import { FileText, Loader2, Plus, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useUIStore } from "@/stores/ui";
import { errorMessage } from "@/lib/utils";

export default function WorkspacePage() {
  const router = useRouter();
  const documents = useQuery(api.documents.list);
  const createDoc = useMutation(api.documents.create);
  const activeWorkspaceId = useUIStore((s) => s.activeWorkspaceId);
  const [creating, setCreating] = useState(false);

  const onCreate = async () => {
    setCreating(true);
    try {
      const id = await createDoc(
        activeWorkspaceId ? { workspaceId: activeWorkspaceId } : {},
      );
      router.push(`/dashboard/documents/${id}`);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create."));
      setCreating(false);
    }
  };

  const recent = documents?.slice(0, 5) ?? [];

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Writing Workspace
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Jump back in
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground sm:text-base">
          Pick a recent draft or spin up something new. Grammar and AI
          rewrites run automatically as you type.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={onCreate}
          disabled={creating}
          className="group flex items-start gap-4 rounded-2xl border border-primary/30 bg-primary/5 p-5 text-left transition hover:bg-primary/10 disabled:opacity-70"
        >
          <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground">
            {creating ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <Plus className="size-5" />
            )}
          </span>
          <div>
            <p className="font-semibold text-foreground">New document</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Blank canvas with autosave and inline AI ready to go.
            </p>
          </div>
        </button>

        <Link
          href="/dashboard/documents"
          className="group flex items-start gap-4 rounded-2xl border border-border bg-card p-5 transition hover:bg-muted"
        >
          <span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
            <FileText className="size-5" />
          </span>
          <div>
            <p className="font-semibold text-foreground">Open documents</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Browse everything you&apos;ve written so far.
            </p>
          </div>
        </Link>
      </div>

      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Recent</h2>
          <Link
            href="/dashboard/documents"
            className="text-xs font-semibold text-primary hover:underline"
          >
            View all →
          </Link>
        </div>
        {documents === undefined && (
          <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
            Loading…
          </div>
        )}
        {documents && recent.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
            <Sparkles className="mx-auto mb-2 size-5 text-primary" />
            No documents yet. Create one to see it here.
          </div>
        )}
        {recent.length > 0 && (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {recent.map((doc) => (
              <li key={doc._id}>
                <Link
                  href={`/dashboard/documents/${doc._id}`}
                  className="flex items-center justify-between px-5 py-4 transition hover:bg-muted"
                >
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 place-items-center rounded-lg bg-accent text-accent-foreground">
                      <FileText className="size-4" />
                    </span>
                    <span className="font-medium text-foreground">
                      {doc.title || "Untitled"}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">Open →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {creating && (
        <div className="text-xs text-muted-foreground">
          <Loader2 className="mr-2 inline size-3 animate-spin" />
          Creating document…
        </div>
      )}

      <Button
        variant="outline"
        onClick={onCreate}
        disabled={creating}
        className="sm:hidden"
      >
        <Plus className="size-4" /> Quick new
      </Button>
    </div>
  );
}
