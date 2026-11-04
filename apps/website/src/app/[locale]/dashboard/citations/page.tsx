"use client";


import {LibraryNavigation} from "@/components/research/library-navigation";
import {Link} from "@/i18n/navigation";
import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/editor-api";
import { useQuery } from "@/lib/postgres/editor-api";
import { AlertTriangle, BookMarked, Copy, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useUIStore } from "@/stores/ui";
import { cn } from "@/lib/utils";

type Style = "apa" | "mla" | "ieee" | "chicago";

/**
 * Citations page. Renders every workspace source in a chosen style
 * (APA / MLA / IEEE / Chicago) with three column views:
 *   - in-text marker (copyable into the editor)
 *   - footnote (Chicago-shaped)
 *   - full bibliography entry
 *
 * If the user has an open document (picked below), we also run the
 * audit pass and surface missing / unused citations.
 */
export default function CitationsPage() {
  const ui = useUiText();

  const activeWorkspaceId = useUIStore((s) => s.activeWorkspaceId);
  const workspaces = useQuery(api.workspaces.listMine);
  const workspaceId =
    activeWorkspaceId ??
    workspaces?.find((w) => w.personal)?._id ??
    workspaces?.[0]?._id ??
    null;

  const [style, setStyle] = useState<Style>("apa");

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          {ui("Citations")}</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          {ui("Every saved research source, rendered in the citation style you pick. Copy the in-text marker into your document; the bibliography section below is ready to paste at the end.")}</p>
      </header>

      <LibraryNavigation active="citations" />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Style:")}</span>
        {(["apa", "mla", "ieee", "chicago"] as Style[]).map((s) => (
          <button
            type="button"
            key={s}
            onClick={() => setStyle(s)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] transition",
              style === s
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:bg-muted",
            )}
          >
            {s}
          </button>
        ))}
      </div>

      {workspaceId === null ? (
        <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
          {ui("Pick a workspace in the sidebar first.")}</div>
      ) : (
        <CitationsList workspaceId={workspaceId} style={style} />
      )}
    </div>
  );
}

function CitationsList({
  workspaceId,
  style,
}: {
  workspaceId: import("@/lib/postgres/ids").Id<"workspaces">;
  style: Style;
}) {
  const ui = useUiText();

  const rendered = useQuery(api.citations.renderAll, { workspaceId, style });

  if (rendered === undefined) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />{ui(" Loading citations…")}</div>
    );
  }
  if (rendered.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
        <BookMarked className="mx-auto mb-2 size-6 text-primary" />
        <p>{ui("No sources saved yet. Head to Research to add some.")}</p>
        <Link href="/dashboard/library" className="mt-3 inline-flex min-h-11 items-center text-primary underline underline-offset-4">{ui("Back to library")}</Link></div>
    );
  }

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">{ui("In-text + footnote")}</h2>
        <ul className="mt-3 grid gap-2">
          {rendered.map((r) => (
            <li
              key={r.sourceId}
              className="grid gap-2 rounded-xl border border-border bg-card p-4"
            >
              <CopyableField label={ui("In-text")} value={r.inText} />
              <CopyableField label={ui("Footnote")} value={r.footnote} />
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h2 className="text-lg font-semibold">{ui("Bibliography")}</h2>
        <ol className="mt-3 grid gap-2">
          {rendered.map((r, i) => (
            <li
              key={r.sourceId}
              className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-4"
            >
              <p className="text-sm text-foreground">
                {style === "ieee" && (
                  <span className="me-2 font-mono text-muted-foreground">
                    [{i + 1}]
                  </span>
                )}
                {renderItalics(r.bibliography)}
              </p>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={ui("Copy entry")}
                onClick={() => void copyRich(r.bibliography)}
              >
                <Copy className="size-3.5" />
              </Button>
            </li>
          ))}
        </ol>
      </div>
      <AuditSection workspaceId={workspaceId} />
    </section>
  );
}

function CopyableField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {label}
        </p>
        <p className="mt-1 truncate text-sm font-mono">{value}</p>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Copy ${label}`}
        onClick={() => {
          navigator.clipboard.writeText(value);
          toast.success(`${label} copied.`);
        }}
      >
        <Copy className="size-3.5" />
      </Button>
    </div>
  );
}

function AuditSection({
  workspaceId,
}: {
  workspaceId: import("@/lib/postgres/ids").Id<"workspaces">;
}) {
  const ui = useUiText();

  const [documentId, setDocumentId] = useState<
    import("@/lib/postgres/ids").Id<"documents"> | ""
  >("");
  const documents = useQuery(api.documents.list);
  const workspaceDocs = documents?.filter((d) => d.workspaceId === workspaceId);
  const audit = useQuery(
    api.citations.audit,
    documentId ? { documentId } : "skip",
  );

  return (
    <div>
      <h2 className="text-lg font-semibold">{ui("Audit a document")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {ui("Pick a document to check for missing citations (in-text markers with no matching source) and unused sources (saved sources not referenced anywhere).")}</p>
      <select
        value={documentId as string}
        onChange={(e) =>
          setDocumentId(
            e.target.value as
              | import("@/lib/postgres/ids").Id<"documents">
              | "",
          )
        }
        className="mt-3 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
      >
        <option value="">{ui("Choose a document…")}</option>
        {workspaceDocs?.map((d) => (
          <option key={d._id} value={d._id}>
            {d.title || "Untitled"}
          </option>
        ))}
      </select>
      {audit && (
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="flex items-center gap-2 text-xs font-semibold text-destructive">
              <AlertTriangle className="size-3.5" />
              {ui("Missing citations (")}{audit.missing.length})
            </p>
            {audit.missing.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {ui("Every marker resolves.")}</p>
            ) : (
              <ul className="mt-2 grid gap-1 text-xs font-mono">
                {audit.missing.map((m, i) => (
                  <li key={i} className="text-destructive">
                    {m}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs font-semibold text-primary">
              {ui("Unused sources (")}{audit.unusedSources.length})
            </p>
            {audit.unusedSources.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {ui("Every saved source is cited.")}</p>
            ) : (
              <ul className="mt-2 grid gap-1 text-xs">
                {audit.unusedSources.map((s) => (
                  <li key={s._id} className="text-muted-foreground">
                    {s.title}
                    {s.year ? ` (${s.year})` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Render a formatter string (which uses `*…*` for italicised
 * journal / title runs) as a safe React node tree. Text outside
 * the italic runs is emitted as plain strings — never
 * dangerouslySetInnerHTML — so a malicious source title can't
 * inject HTML/scripts. React handles the escaping automatically.
 */
function renderItalics(s: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  const re = /\*([^*]+)\*/g;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = re.exec(s)) !== null) {
    if (m.index > cursor) parts.push(s.slice(cursor, m.index));
    parts.push(<em key={idx++}>{m[1]}</em>);
    cursor = m.index + m[0].length;
  }
  if (cursor < s.length) parts.push(s.slice(cursor));
  return parts;
}

/**
 * Copy a formatter string to the clipboard as both rich HTML
 * (`*…*` → `<em>`, everything else escaped) AND plain text
 * (asterisks stripped so pasting into a plain-text field looks
 * natural). Falls back to plain-text write if the Clipboard API
 * doesn't support rich payloads (e.g. Safari, older Firefox).
 */
async function copyRich(s: string): Promise<void> {
  const plain = s.replace(/\*([^*]+)\*/g, "$1");
  const html = s.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return ch;
    }
  }).replace(/\*([^*]+)\*/g, "<em>$1</em>");
  try {
    if (
      typeof ClipboardItem !== "undefined" &&
      navigator.clipboard.write
    ) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
    } else {
      await navigator.clipboard.writeText(plain);
    }
    toast.success("Copied.");
  } catch {
    // Even the fallback write can fail behind restrictive permissions.
    await navigator.clipboard.writeText(plain).catch(() => {});
    toast.success("Copied.");
  }
}
