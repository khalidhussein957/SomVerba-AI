"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/editor-api";
import {
  useAction,
  useMutation,
  usePaginatedQuery,
  useQuery,
} from "@/lib/postgres/editor-api";
import { FileText, Link2, Loader2, Plus, Search, Upload } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {useRouter} from "@/i18n/navigation";

import { useRef, useState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { convertDocx } from "@/lib/import-docx";
import { useUIStore } from "@/stores/ui";
import { errorMessage } from "@/lib/utils";

const DAY = 24 * 60 * 60 * 1000;

/** Today / Yesterday / Previous 7 days / Earlier, by local midnight. */
function dateGroup(ts: number): string {
  const midnight = new Date().setHours(0, 0, 0, 0);
  if (ts >= midnight) return "Today";
  if (ts >= midnight - DAY) return "Yesterday";
  if (ts >= midnight - 7 * DAY) return "Previous 7 days";
  return "Earlier";
}

export default function DocumentsPage() {
  const ui = useUiText();

  const router = useRouter();
  const createDoc = useMutation(api.documents.create);
  const updateContent = useMutation(api.documents.updateContent);
  const generateImportUploadUrl = useMutation(
    api.importDocxUpload.generateImportUploadUrl,
  );
  const importDocx = useAction(api.importDocx.run);
  const importGoogleDoc = useAction(api.importDocx.fromGoogleDocs);
  const activeWorkspaceId = useUIStore((s) => s.activeWorkspaceId);
  // Only query a workspace we're a member of: the persisted id can be
  // stale (removed, or another account on this browser) or still null.
  const workspaces = useQuery(api.workspaces.listMine);
  const workspace =
    workspaces?.find((w) => w._id === activeWorkspaceId) ??
    workspaces?.find((w) => w.personal) ??
    workspaces?.[0];
  // Search is applied by the server before pagination.
  const [query,setQuery]=useState("");
  const [search,setSearch]=useState("");
  useEffect(()=>{const timer=setTimeout(()=>setSearch(query.trim()),250);return()=>clearTimeout(timer);},[query]);
  const { results, status, loadMore } = usePaginatedQuery(
    api.documents.listForWorkspace,
    workspace ? { workspaceId: workspace._id, search } : "skip",
    { initialNumItems: 40 },
  );
  const documents = status === "LoadingFirstPage" ? undefined : results;
  const [busy, setBusy] = useState<"create" | "upload" | "gdocs" | null>(null);

  const [gdocsUrl, setGdocsUrl] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const newDoc = (title?: string) =>
    createDoc({
      ...(workspace && { workspaceId: workspace._id }),
      ...(title && { title }),
    });

  const onCreate = async () => {
    setBusy("create");
    try {
      router.push(`/dashboard/documents/${await newDoc()}`);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create."));
      setBusy(null);
    }
  };

  // Convert first, then create: a failed import leaves no empty doc.
  const runImport = async (
    kind: "upload" | "gdocs",
    label: string,
    convert: () => Promise<{ json: string; title: string }>,
  ) => {
    setBusy(kind);
    const t = toast.loading(`Importing ${label}…`);
    try {
      const { json, title } = await convert();
      const id = await newDoc(title);
      await updateContent({ id, contentJson: json });
      toast.success("Imported.", { id: t });
      router.push(`/dashboard/documents/${id}`);
    } catch (err) {
      toast.error(errorMessage(err, "Import failed."), { id: t });
      setBusy(null);
    }
  };

  const onUpload = (file: File) =>
    runImport("upload", file.name, async () => {
      const r = await convertDocx(file, generateImportUploadUrl, importDocx);
      return { ...r, title: r.title || file.name.replace(/\.docx$/i, "") };
    });

  const onGoogleImport = (url: string) =>
    runImport("gdocs", "Google Doc", () => importGoogleDoc({ url }));

  const q = query.trim().toLowerCase();
  const shown = (documents ?? []).filter((d) =>
    (d.title || "Untitled").toLowerCase().includes(q),
  );
  // Pages arrive newest edit first, so groups come out in order.
  const groups = Map.groupBy(shown, (d) => dateGroup(d.updatedAt));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
            {ui("Documents")}</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            {workspace?.name ?? "Your drafts"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={query} maxLength={200}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={ui("Search documents")}
              aria-label={ui("Search documents")}
              className="w-56 ps-9"
            />
          </div>
          <Button
            variant="outline"
            onClick={() => fileInput.current?.click()}
            disabled={busy !== null}
          >
            {busy === "upload" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
            {ui("Upload .docx")}</Button>
          <Button
            variant="outline"
            onClick={() => setGdocsUrl(gdocsUrl === null ? "" : null)}
            disabled={busy !== null}
          >
            {busy === "gdocs" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Link2 className="size-4" />
            )}
            {ui("Import from Google Docs")}</Button>
          <Button onClick={onCreate} disabled={busy !== null}>
            {busy === "create" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Plus className="size-4" />
            )}
            {ui("New document")}</Button>
          <input
            ref={fileInput}
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = ""; // allow picking the same file again
              if (file) void onUpload(file);
            }}
          />
        </div>
      </div>

      {gdocsUrl !== null && (
        <form
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (gdocsUrl.trim()) void onGoogleImport(gdocsUrl.trim());
          }}
        >
          <Input
            type="url"
            autoFocus
            required
            value={gdocsUrl}
            onChange={(e) => setGdocsUrl(e.target.value)}
            placeholder={ui("https://docs.google.com/document/d/…")}
            aria-label={ui("Google Docs link")}
            className="min-w-0 flex-1"
          />
          <Button type="submit" disabled={busy !== null}>
            {ui("Import")}</Button>
          <p className="w-full text-xs text-muted-foreground">
            {ui("The doc must be shared as “Anyone with the link”.")}</p>
        </form>
      )}

      {documents === undefined && (
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {ui("Loading documents…")}</div>
      )}

      {documents && documents.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-10 text-center">
          <FileText className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-4 font-semibold">{ui("No documents yet")}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {ui("Create your first draft, or upload a Word document to start from.")}</p>
          <Button className="mt-6" onClick={onCreate} disabled={busy !== null}>
            <Plus className="size-4" />{ui(" Create a document")}</Button>
        </div>
      )}

      {documents && documents.length > 0 && shown.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {ui("No documents match “")}{query.trim()}{ui("”.")}</p>
      )}

      {[...groups].map(([group, docs]) => (
        <section key={group} className="space-y-3">
          <h2 className="text-sm font-semibold text-muted-foreground">
            {group}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {docs.map((doc) => (
              <li key={doc._id}>
                <Link
                  href={`/dashboard/documents/${doc._id}`}
                  className="flex h-36 flex-col justify-between rounded-xl border border-border bg-card p-4 transition hover:border-primary/40 hover:shadow-sm"
                >
                  <div>
                    <FileText className="size-5 text-primary" />
                    <p className="mt-3 line-clamp-2 font-semibold text-foreground">
                      {doc.title || "Untitled"}
                    </p>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {ui("Edited ")}{relativeTime(doc.updatedAt)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            onClick={() => loadMore(40)}
            disabled={status === "LoadingMore"}
          >
            {status === "LoadingMore" && (
              <Loader2 className="size-4 animate-spin" />
            )}
            {ui("Load more")}</Button>
        </div>
      )}
    </div>
  );
}

function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Date(ts).toLocaleDateString();
}
