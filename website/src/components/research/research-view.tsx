"use client";

import { Link } from "@/i18n/navigation";
import { useUiText } from "@/i18n/use-ui-text";
import { SourceMetadata } from "@/components/research/source-metadata";

import { api } from "@/lib/postgres/editor-api";
import type { Id } from "@/lib/postgres/ids";
import {
  useAction,
  useMutation,
  usePaginatedQuery,
  useQuery,
} from "@/lib/postgres/editor-api";
import {
  BookMarked,
  ExternalLink,
  FileText,
  Loader2,
  Save,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { useRef, useState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUIStore } from "@/stores/ui";
import { cn, errorMessage } from "@/lib/utils";

type Provider = "crossref" | "openalex" | "arxiv" | "semantic-scholar";

/**
 * Research library page. Two lanes:
 *   1. Files — upload PDFs / DOCX; extraction runs server-side and
 *      produces researchSources rows that feed the AI context.
 *   2. External search — query Crossref/OpenAlex/arXiv/Semantic
 *      Scholar; save results into the current workspace as sources.
 *
 * Sources (both flavours) show up in the bottom "Saved sources" list
 * for review + delete.
 */
export function ResearchView({ mode }: { mode: "library" | "search" | "all" }) {
  const ui = useUiText();

  const activeWorkspaceId = useUIStore((s) => s.activeWorkspaceId);
  const workspaces = useQuery(api.workspaces.listMine);
  const workspaceId =
    activeWorkspaceId ??
    workspaces?.find((w) => w.personal)?._id ??
    workspaces?.[0]?._id ??
    null;

  useEffect(()=>{if(workspaceId&&window.location.hash==="#upload-source")document.querySelector<HTMLButtonElement>("#upload-source button")?.focus();},[workspaceId]);
  return (
    <div className="mx-auto max-w-5xl space-y-10">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          {ui("Research")}
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {ui(
            mode === "search"
              ? "Find papers"
              : mode === "library"
                ? "Library"
                : "Sources + files",
          )}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          {ui(
            mode === "search"
              ? "Find academic papers, review the source details, and save useful results to your library."
              : "Keep your saved papers and uploaded reports together. Use them for citations and AI research context.",
          )}
        </p>
      </header>

      <nav
        aria-label={ui("Research navigation")}
        className="flex flex-wrap gap-5 border-b border-border pb-3 text-sm"
      >
        <Link
          href="/dashboard/library"
          aria-current={mode === "library" ? "page" : undefined}
          className={
            mode === "library"
              ? "font-semibold text-primary"
              : "text-muted-foreground"
          }
        >
          {ui("Library")}
        </Link>
        <Link
          href="/dashboard/find-papers"
          aria-current={mode === "search" ? "page" : undefined}
          className={
            mode === "search"
              ? "font-semibold text-primary"
              : "text-muted-foreground"
          }
        >
          {ui("Find papers")}
        </Link>
        <Link href="/dashboard/citations" className="text-muted-foreground">
          {ui("Citations")}
        </Link>
      </nav>
      {workspaceId === null ? (
        <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
          {ui("Pick a workspace in the sidebar first.")}
        </div>
      ) : (
        <>
          {mode !== "search" && <FilesSection workspaceId={workspaceId} />}
          {mode !== "search" && (
            <LibraryImport key={workspaceId} workspaceId={workspaceId} />
          )}
          {mode !== "library" && <SearchSection workspaceId={workspaceId} />}
          {mode !== "search" && (
            <SavedSourcesSection workspaceId={workspaceId} />
          )}
        </>
      )}
    </div>
  );
}

// ─── Files upload + list ────────────────────────────────────────────

function FilesSection({ workspaceId }: { workspaceId: Id<"workspaces"> }) {
  const ui = useUiText();

  const files = useQuery(api.files.listForWorkspace, { workspaceId });
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  const saveUpload = useMutation(api.files.saveUpload);
  const removeFile = useMutation(api.files.remove);
  const retryFile = useMutation(api.files.retryProcessing);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const onPickFile = () => inputRef.current?.click();

  const onFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // clear so re-picking the same file works
    if (!file) return;
    setUploading(true);
    try {
      const url = await generateUploadUrl({ workspaceId });
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!res.ok) {
        throw new Error(`Upload failed (${res.status})`);
      }
      const { storageId } = (await res.json()) as { storageId: string };
      await saveUpload({
        workspaceId,
        storageId: storageId as unknown as Id<"_storage">,
        name: file.name,
        contentType: file.type,
        size: file.size,
      });
      toast.success(`Uploaded ${file.name}. Extracting…`);
    } catch (err) {
      toast.error(errorMessage(err, "Upload failed."));
    } finally {
      setUploading(false);
    }
  };

  return (
    <section id="upload-source" className="scroll-mt-20">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">{ui("Files")}</h2>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="hidden"
          onChange={(e) => void onFileChosen(e)}
        />
        <Button onClick={onPickFile} disabled={uploading}>
          {uploading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Upload className="size-4" />
          )}
          {ui("Upload file")}
        </Button>
      </div>

      {files === undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {ui(" Loading files…")}
        </div>
      )}

      {files && files.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
          <FileText className="mx-auto mb-2 size-6 text-primary" />
          {ui("Drop a PDF or DOCX here to get started (10 MB max).")}
        </div>
      )}

      {files && files.length > 0 && (
        <ul className="grid gap-2">
          {files.map((f) => (
            <li
              key={f._id}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{f.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  {formatBytes(f.size)} ·{" "}
                  <StatusBadge status={f.processingStatus} />
                  {f.processingStatus === "done" &&
                    f.sourceCount !== undefined && (
                      <span>
                        {" "}
                        · {f.sourceCount}
                        {ui(" extracted chunk")}
                        {f.sourceCount === 1 ? "" : "s"}
                      </span>
                    )}
                </p>
                {f.errorMessage && (
                  <p className="mt-1 text-[11px] text-destructive">
                    {f.errorMessage}
                  </p>
                )}
              </div>
              {f.processingStatus === "failed" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={retryingId === f._id}
                  onClick={async () => {
                    setRetryingId(f._id);
                    try {
                      await retryFile({ fileId: f._id });
                      toast.success("Retrying…");
                    } catch (err) {
                      toast.error(errorMessage(err, "Retry failed."));
                    } finally {
                      setRetryingId(null);
                    }
                  }}
                >
                  {retryingId === f._id ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    "Retry"
                  )}
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={ui("Delete file")}
                onClick={async () => {
                  if (!window.confirm(`Delete ${f.name}?`)) return;
                  try {
                    await removeFile({ fileId: f._id });
                    toast.success("File deleted.");
                  } catch (err) {
                    toast.error(errorMessage(err, "Delete failed."));
                  }
                }}
                className="text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StatusBadge({
  status,
}: {
  status: "pending" | "processing" | "done" | "failed";
}) {
  const map: Record<typeof status, { label: string; tone: string }> = {
    pending: { label: "queued", tone: "text-muted-foreground" },
    processing: { label: "extracting…", tone: "text-primary" },
    done: { label: "ready", tone: "text-primary" },
    failed: { label: "failed", tone: "text-destructive" },
  };
  const m = map[status];
  return <span className={m.tone}>{m.label}</span>;
}

// ─── External search ────────────────────────────────────────────────

function SearchSection({ workspaceId }: { workspaceId: Id<"workspaces"> }) {
  const ui = useUiText();

  const search = useAction(api.ai.research.search);
  const saveSource = useMutation(api.researchSources.saveSearchResult);
  const [query, setQuery] = useState("");
  const [providers, setProviders] = useState<Provider[]>([
    "crossref",
    "openalex",
    "arxiv",
    "semantic-scholar",
  ]);
  const [yearFrom, setYearFrom] = useState("");
  const [yearTo, setYearTo] = useState("");
  const [results, setResults] = useState<Awaited<
    ReturnType<typeof search>
  > | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);

  const toggle = (p: Provider) =>
    setProviders((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
    );

  const onSearch = async () => {
    if (busy) return;
    const q = query.trim();
    if (q.length === 0) {
      toast.error("Enter a query first.");
      return;
    }
    // Parse + validate year filters before the round-trip. A bad
    // input on either side used to sail through as NaN and get
    // rejected server-side with an opaque "Invalid argument" error.
    const parseYear = (raw: string): number | undefined => {
      const trimmed = raw.trim();
      if (trimmed.length === 0) return undefined;
      const n = Number(trimmed);
      if (!Number.isInteger(n) || n < 1000 || n > 3000) {
        throw new Error(`"${trimmed}" isn't a valid year.`);
      }
      return n;
    };
    let yFrom: number | undefined;
    let yTo: number | undefined;
    try {
      yFrom = parseYear(yearFrom);
      yTo = parseYear(yearTo);
      if (yFrom !== undefined && yTo !== undefined && yFrom > yTo) {
        throw new Error("Year range is inverted.");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Bad year filter."));
      return;
    }
    setBusy(true);
    setResults(null);
    try {
      const res = await search({
        workspaceId,
        query: q,
        providers,
        yearFrom: yFrom,
        yearTo: yTo,
      });
      setResults(res);
      if (res.length === 0) toast.error("No matches.");
    } catch (err) {
      toast.error(errorMessage(err, "Search failed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h2 className="text-lg font-semibold">{ui("Search the academic web")}</h2>
      <div className="mt-3 grid gap-3 rounded-2xl border border-border bg-card p-4">
        <div className="flex gap-2">
          <Input
            value={query}
            aria-label={ui("Search academic papers")}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={ui("e.g. attention is all you need")}
            onKeyDown={(e) => {
              if (e.key === "Enter") void onSearch();
            }}
          />
          <Button onClick={() => void onSearch()} disabled={busy}>
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Search className="size-4" />
            )}
            {ui("Search")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{ui("Providers:")}</span>
          {(
            ["crossref", "openalex", "arxiv", "semantic-scholar"] as Provider[]
          ).map((p) => (
            <button
              type="button"
              key={p}
              onClick={() => toggle(p)}
              className={cn(
                "rounded-full border px-2 py-0.5 transition",
                providers.includes(p)
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted",
              )}
            >
              {p}
            </button>
          ))}
          <span className="ms-4 text-muted-foreground">{ui("Years:")}</span>
          <Input
            value={yearFrom}
            onChange={(e) => setYearFrom(e.target.value)}
            placeholder={ui("from")}
            className="h-7 w-16 text-xs"
          />
          <Input
            value={yearTo}
            onChange={(e) => setYearTo(e.target.value)}
            placeholder={ui("to")}
            className="h-7 w-16 text-xs"
          />
        </div>
      </div>

      {results === null && !busy && (
        <div className="mt-6 rounded-xl border border-dashed border-border p-6">
          <p className="font-medium">
            {ui("Start with a topic or a research question.")}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {ui(
              "Choose an example, then press Search. Results can be saved to Library.",
            )}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {[
              "Access to education in Somalia",
              "AI feedback in academic writing",
              "Climate resilience in East Africa",
            ].map((example) => (
              <button
                key={example}
                type="button"
                className="rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => setQuery(ui(example))}
              >
                {ui(example)}
              </button>
            ))}
          </div>
        </div>
      )}
      {busy && (
        <p role="status" className="mt-5 text-sm text-muted-foreground">
          {ui("Searching academic sources…")}
        </p>
      )}
      {results?.length === 0 && (
        <p role="status" className="mt-5 text-sm text-muted-foreground">
          {ui(
            "No results returned. Try a different query; a provider may be unavailable.",
          )}
        </p>
      )}
      {results !== null && results.length > 0 && (
        <ul className="mt-4 grid gap-2">
          {results.map((r, index) => (
            <li
              key={`${r.provider}:${r.externalId || index}`}
              className="rounded-xl border border-border bg-card p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">
                    {r.title}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {r.authors.slice(0, 4).join(", ")}
                    {r.authors.length > 4 ? ui(" et al.") : ""}
                    {r.year ? ` · ${r.year}` : ""}
                    {r.journal ? ` · ${r.journal}` : ""}
                    <span className="ms-2 rounded-full bg-muted px-2 py-0.5 uppercase tracking-[0.14em]">
                      {r.provider}
                    </span>
                    {r.citationCount !== undefined && r.citationCount > 0 && (
                      <span className="ms-2 text-primary">
                        {r.citationCount}
                        {ui(" cites")}
                      </span>
                    )}
                  </p>
                  <SourceMetadata
                    provenance={r.provenance}
                    openAccess={r.openAccess}
                  />
                  {r.abstract && (
                    <p className="mt-2 line-clamp-3 text-xs text-secondary-foreground">
                      {r.abstract}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1">
                  {r.url && (
                    <a
                      href={r.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-primary hover:underline"
                    >
                      <ExternalLink className="me-1 inline size-3" />
                      {ui("Open")}
                    </a>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      saving === `${r.provider}:${r.externalId || index}`
                    }
                    onClick={async () => {
                      setSaving(`${r.provider}:${r.externalId || index}`);
                      try {
                        await saveSource({
                          workspaceId,
                          title: r.title,
                          url: r.url,
                          content: r.abstract ?? "",
                          authors: r.authors,
                          year: r.year,
                          doi: r.doi,
                          journal: r.journal,
                          origin: r.provider,
                          externalId: r.externalId,
                          provenance: r.provenance,
                          openAccess: r.openAccess,
                        });
                        toast.success(`Saved: ${r.title}`);
                      } catch (err) {
                        toast.error(errorMessage(err, "Failed."));
                      } finally {
                        setSaving(null);
                      }
                    }}
                  >
                    {saving === `${r.provider}:${r.externalId || index}` ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    {ui("Save")}
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ─── Saved sources list ─────────────────────────────────────────────

function SavedSourcesSection({
  workspaceId,
}: {
  workspaceId: Id<"workspaces">;
}) {
  const ui = useUiText();

  const { results, status, loadMore } = usePaginatedQuery(
    api.researchSources.listPageForWorkspace,
    { workspaceId },
    { initialNumItems: 25 },
  );
  const sources = status === "LoadingFirstPage" ? undefined : results;
  const remove = useMutation(api.researchSources.remove);

  return (
    <section>
      <h2 className="text-lg font-semibold">{ui("Saved sources")}</h2>
      {sources === undefined && (
        <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {ui(" Loading…")}
        </div>
      )}
      {sources && sources.length === 0 && (
        <div className="mt-3 rounded-2xl border border-dashed border-border bg-muted/40 p-6 text-center text-sm text-muted-foreground">
          <BookMarked className="mx-auto mb-2 size-5 text-primary" />
          {ui("No sources yet. Upload a file or run a search.")}
        </div>
      )}
      {sources && sources.length > 0 && (
        <ul className="mt-3 grid gap-2">
          {sources.map((s) => (
            <li
              key={s._id}
              className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-4"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{s.title}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {(s.authors ?? []).slice(0, 3).join(", ")}
                  {(s.authors?.length ?? 0) > 3 ? ui(" et al.") : ""}
                  {s.year ? ` · ${s.year}` : ""}
                  {s.journal ? ` · ${s.journal}` : ""}
                  {s.doi && (
                    <span className="ms-2">
                      {ui("DOI:")}{" "}
                      <a
                        href={`https://doi.org/${s.doi}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary hover:underline"
                      >
                        {s.doi}
                      </a>
                    </span>
                  )}
                  {s.origin && (
                    <span className="ms-2 rounded-full bg-muted px-2 py-0.5 uppercase tracking-[0.14em]">
                      {s.origin}
                    </span>
                  )}
                </p>
                <SourceMetadata
                  provenance={s.provenance}
                  openAccess={s.openAccess}
                />
                {s.content && (
                  <p className="mt-2 line-clamp-2 text-xs text-secondary-foreground">
                    {s.content}
                  </p>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={ui("Delete source")}
                onClick={async () => {
                  if (!window.confirm(`Delete "${s.title}"?`)) return;
                  try {
                    await remove({ id: s._id });
                    toast.success("Source deleted.");
                  } catch (err) {
                    toast.error(errorMessage(err, "Failed."));
                  }
                }}
                className="text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <div className="mt-3 flex justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadMore(25)}
            disabled={status === "LoadingMore"}
          >
            {status === "LoadingMore" && (
              <Loader2 className="size-3.5 animate-spin" />
            )}
            {ui("Load more")}
          </Button>
        </div>
      )}
    </section>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function LibraryImport({ workspaceId }: { workspaceId: Id<"workspaces"> }) {
  const ui = useUiText();
  const input = useRef<HTMLInputElement>(null);
  const importRefs = useMutation(api.citationImport.importRefs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    inserted: number;
    duplicates: number;
    skipped: number;
    trimmed: number;
  } | null>(null);
  return (
    <section className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border p-5">
      <div>
        <h2 className="font-semibold">{ui("Import references")}</h2>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">
          {ui(
            "Bring an RIS or BibTeX file into this workspace. Citation tools use the saved source details.",
          )}
        </p>
        {error && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {error}
          </p>
        )}
        {result && (
          <p role="status" className="mt-2 text-sm">
            {ui("Imported sources")}: {result.inserted} · {ui("Duplicates")}:{" "}
            {result.duplicates} · {ui("Skipped")}: {result.skipped} ·{" "}
            {ui("Not processed")}: {result.trimmed}
          </p>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept=".ris,.bib,.bibtex,text/plain"
        aria-label={ui("Import RIS/BibTeX")}
        className="sr-only"
        disabled={busy}
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file || busy) return;
          setError("");
          setResult(null);
          if (file.size > 500000) {
            setError(ui("Choose a reference file smaller than 500 KB."));
            return;
          }
          setBusy(true);
          try {
            const data = await importRefs({
              workspaceId,
              text: await file.text(),
            });
            if (data.format === "unknown")
              setError(ui("This file is not a supported RIS or BibTeX file."));
            else setResult(data);
          } catch (err) {
            setError(ui(errorMessage(err, "Import failed.")));
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Upload className="size-4" />
        )}
        {ui("Import RIS/BibTeX")}
      </Button>
    </section>
  );
}
