"use client";

import { Dialog } from "@base-ui/react/dialog";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import usePresence from "@convex-dev/presence/react";
import { useTiptapSync } from "@convex-dev/prosemirror-sync/tiptap";
import { sendableSteps } from "prosemirror-collab";
import {
  useAction,
  useConvex,
  useConvexAuth,
  useMutation,
  useQuery,
} from "convex/react";
import {
  AlertTriangle,
  BookOpen,
  Eye,
  Loader2,
  Maximize2,
  Minimize2,
  PanelTop,
  PanelRightClose,
  PanelRightOpen,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedCallback } from "@/lib/debounce";
import { useNow } from "@/hooks/use-now";
import { useStreamingRewrite } from "@/lib/use-streaming-rewrite";
import { convertDocx } from "@/lib/import-docx";
import { useUIStore } from "@/stores/ui";
import { CompactToolbar } from "./compact-toolbar";
import { MarginNotes } from "./margin-notes";
import { EditorRibbon } from "./editor-ribbon";
import { FindReplaceDialog } from "./find-replace-dialog";
import { InlineEditorPopover } from "./inline-editor-popover";
import {
  EditorRightPanel,
  type ActiveSuggestion,
  type GrammarIssue,
  type OutlineEntry,
  type RewriteIntent,
} from "./editor-right-panel";

import { generateHTML } from "@tiptap/core";
import { Color } from "@tiptap/extension-color";
import { FontFamily } from "@tiptap/extension-font-family";
import { Highlight } from "@tiptap/extension-highlight";
import Placeholder from "@tiptap/extension-placeholder";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { Table } from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import {
  EditorContent,
  type JSONContent,
  useEditor,
  useEditorState,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { diffWordsWithSpace } from "diff";
import {
  Bookmark,
  BookmarkCommands,
  CrossReference,
} from "./extensions/bookmarks";
import { PageBreak, SectionBreak } from "./extensions/breaks";
import { Columns } from "./extensions/columns";
import { Mention } from "./extensions/mention";
import { MentionPicker } from "./mention-picker";
import { Claim } from "./extensions/claim";
import { Comment } from "./extensions/comment";
import { FindReplace } from "./extensions/find-replace";
import { CollabCursors, collabCursorsKey } from "./extensions/collab-cursors";
import { ImageWithResize } from "./extensions/image-resize";
import {
  Footnote,
  FootnoteCommands,
  FootnoteItem,
  FootnoteList,
} from "./extensions/footnotes";
import { MathBlock, MathInline } from "./extensions/math";
import { FontSize } from "./extensions/font-size";
import { LineHeight } from "./extensions/line-height";
import { ListStyle } from "./extensions/list-style";
import { PageLayout } from "./extensions/page-layout";
import { ParagraphSpacing } from "./extensions/paragraph-spacing";
import { TextDecor } from "./extensions/text-decor";
import { errorMessage } from "@/lib/utils";

type SaveStatus = "idle" | "saving" | "retrying" | "saved" | "error";

/**
 * Lightweight HTML → Markdown for the export dropdown. Handles the
 * mark-set the editor produces (bold / italic / code / strike / link /
 * headings / lists / blockquote / code blocks / hr). Doesn't try to
 * preserve tables or task lists — anything unrecognised falls through
 * as inner text so the export stays lossy-but-readable. A full pandoc
 * pipeline lives in the roadmap for the DOCX / PDF export batch.
 */
function htmlToMarkdown(html: string): string {
  if (typeof window === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    const kids = () =>
      Array.from(el.childNodes).map(walk).join("");
    switch (el.tagName) {
      case "H1":
        return `# ${kids()}\n\n`;
      case "H2":
        return `## ${kids()}\n\n`;
      case "H3":
        return `### ${kids()}\n\n`;
      case "H4":
        return `#### ${kids()}\n\n`;
      case "H5":
        return `##### ${kids()}\n\n`;
      case "H6":
        return `###### ${kids()}\n\n`;
      case "P":
        return `${kids()}\n\n`;
      case "STRONG":
      case "B":
        return `**${kids()}**`;
      case "EM":
      case "I":
        return `*${kids()}*`;
      case "S":
      case "DEL":
        return `~~${kids()}~~`;
      case "CODE":
        return `\`${kids()}\``;
      case "PRE":
        return `\n\`\`\`\n${el.textContent ?? ""}\n\`\`\`\n\n`;
      case "BLOCKQUOTE":
        return kids()
          .split("\n")
          .map((line) => (line.trim() ? `> ${line}` : ">"))
          .join("\n") + "\n\n";
      case "UL":
        return (
          Array.from(el.children)
            .map((li) => `- ${walk(li).trim()}`)
            .join("\n") + "\n\n"
        );
      case "OL":
        return (
          Array.from(el.children)
            .map((li, i) => `${i + 1}. ${walk(li).trim()}`)
            .join("\n") + "\n\n"
        );
      case "LI":
        return kids();
      case "HR":
        return `\n---\n\n`;
      case "A": {
        const href = el.getAttribute("href") ?? "";
        return `[${kids()}](${href})`;
      }
      case "BR":
        return "\n";
      default:
        return kids();
    }
  };
  return walk(doc.body).trim() + "\n";
}

/** Stored doc JSON, or one empty paragraph if it doesn't parse. */
function parseDocJson(json: string): JSONContent {
  try {
    return JSON.parse(json) as JSONContent;
  } catch {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
}

// Shared extension list — used by the live editor and by generateHTML
// when rendering historical versions in the preview. Kept as a module
// constant so the two surfaces can't drift and generateHTML doesn't
// pay for a fresh array allocation on every preview open.
const EDITOR_EXTENSIONS = [
  StarterKit.configure({
    // Cap undo/redo depth so an 8-hour editing session doesn't build
    // up an unbounded history stack (StarterKit v3 renamed the option
    // from `history` to `undoRedo`).
    undoRedo: { depth: 200 },
    link: {
      openOnClick: false,
      autolink: true,
      HTMLAttributes: {
        class: "text-primary underline underline-offset-4",
        rel: "noopener noreferrer",
        target: "_blank",
      },
    },
  }),
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  Table.configure({
    resizable: true,
    HTMLAttributes: { class: "sv-table" },
  }),
  TableRow,
  TableHeader,
  TableCell,
  Placeholder.configure({ placeholder: "Start writing…" }),
  // Word-like typography stack:
  //   TextStyle holds inline span styling (color / font size / family)
  //   FontFamily binds font-family to TextStyle
  //   FontSize (custom) adds font-size to TextStyle
  //   Color binds text color to TextStyle
  //   Highlight renders a background swatch on selected text
  //   Subscript / Superscript for math + citations
  TextStyle,
  FontFamily.configure({ types: ["textStyle"] }),
  FontSize,
  Color.configure({ types: ["textStyle"] }),
  Highlight.configure({ multicolor: true }),
  Subscript,
  Superscript,
  // Task list ("checklist" in the toolbar) — StarterKit doesn't ship
  // it. Nested support is off since it complicates keyboard shortcuts.
  TaskList,
  TaskItem.configure({ nested: false }),
  // Block-level line-height for Word-style spacing controls.
  LineHeight,
  // Space-before / space-after / hanging-indent controls.
  ParagraphSpacing,
  // Small caps + letter-spacing marks piggybacking on TextStyle
  // (Phase 7.5).
  TextDecor,
  // Ordered-list numbering variants (1 / a / A / i / I).
  ListStyle,
  // In-editor find & replace with match highlighting.
  FindReplace,
  // Inline + block LaTeX equations rendered via KaTeX. Both are
  // registered so the toolbar can offer both variants.
  MathInline,
  MathBlock,
  // Footnote reference + document-tail list + insertFootnote command.
  Footnote,
  FootnoteItem,
  FootnoteList,
  FootnoteCommands,
  // Named bookmarks + cross-reference resolver.
  Bookmark,
  CrossReference,
  BookmarkCommands,
  // Doc-level page layout (paper size / orientation / margins /
  // header + footer) driving both on-screen width and @page CSS.
  PageLayout,
  // Inline comment mark; threads live in convex.commentThreads.
  Comment,
  Claim,
  // Manual page + section break markers.
  PageBreak,
  SectionBreak,
  // Multi-column body wrapper (2 / 3 columns via CSS column-count).
  Columns,
  // @mention inline atom + workspace-member trigger plugin.
  Mention,
  // Image insertion via existing files.saveUpload pipeline. Inline
  // toggled so images sit within paragraphs, matching Word's default.
  // Wrapped by ImageWithResize so users can pick a width preset.
  ImageWithResize.configure({
    inline: false,
    allowBase64: false,
    HTMLAttributes: {
      class: "sv-editor-image",
    },
  }),
];

/**
 * Extension allow-list for `generateHTML` (rendered via
 * `dangerouslySetInnerHTML` in the version-preview pane).
 *
 * Tiptap's HTML serializer only emits the tags each extension
 * declares in its `renderHTML`; every extension here is either a
 * built-in that emits safe tags (headings, lists, table cells, code)
 * or a mark that emits `<span>` with a whitelisted inline `style`.
 * None expose an "insert arbitrary HTML" primitive.
 *
 * If a future extension adds raw HTML capability (image with
 * `srcdoc`, iframe embed, etc.), the historical preview pane needs
 * to route the output through DOMPurify before rendering.
 */

export function DocumentEditor({ docId }: { docId: Id<"documents"> }) {
  const router = useRouter();
  const doc = useQuery(api.documents.get, { id: docId });
  const updateContent = useMutation(api.documents.updateContent);
  const remove = useMutation(api.documents.remove);
  const [syncError, setSyncError] = useState(false);
  const [unsynced, setUnsynced] = useState(false);
  // Real-time co-editing (convex/collab.ts): edits sync as steps, so
  // several editors merge instead of overwriting each other, and the
  // server writes the merged doc back to `contentJson`.
  const sync = useTiptapSync(api.collab, docId, {
    onSyncError: (err) => {
      console.error("Document sync failed", err);
      setSyncError(true);
    },
  });
  // Live cursors (convex/presence.ts) + sync status, only once synced.
  const setCursor = useMutation(api.presence.setCursor);
  const remoteCursors = useQuery(api.presence.cursors, { documentId: docId });
  const collabExtensions = useMemo(
    () =>
      sync.extension
        ? [
            sync.extension,
            CollabCursors.configure({
              onUnsynced: (pending) => {
                setUnsynced(pending);
                // Cleared once everything is confirmed again.
                if (!pending) setSyncError(false);
              },
              onCursor: (cursor) =>
                void setCursor({ documentId: docId, ...cursor }).catch(() => {}),
            }),
          ]
        : [],
    [sync.extension, setCursor, docId],
  );
  // Streaming rewrite: hits the /ai/rewrite/stream httpAction so tokens
  // arrive live. The non-streaming `api.ai.rewrite.run` action still
  // exists for the extension popup + tests that need a plain JSON
  // response; the editor gets the snappier stream instead.
  const streamingRewrite = useStreamingRewrite();
  const checkGrammar = useAction(api.ai.grammar.check);
  const recordFeedback = useMutation(api.ai.feedback.record);
  const createClaim = useMutation(api.claims.create);
  const removeClaim = useMutation(api.claims.remove);
  const generateImageUploadUrl = useMutation(
    api.editorImages.generateUploadUrl,
  );
  const saveEditorImage = useAction(api.editorImages.saveEditorImage);
  const exportDocxAction = useAction(api.exportDocx.run);
  const notifyMentions = useMutation(api.notifications.notifyMentions);
  const generateImportUploadUrl = useMutation(
    api.importDocxUpload.generateImportUploadUrl,
  );
  const importDocxAction = useAction(api.importDocx.run);
  const importFileInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState("");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  // `suggestionSeed` locks in the ProseMirror range (from/to) + the
  // original text at the moment the user clicked an AI action. The
  // rewritten text is derived below from the live streaming hook so
  // partial tokens land in the UI without a stream→state useEffect
  // dance (which the react-hooks/set-state-in-effect rule flags).
  const [suggestionSeed, setSuggestionSeed] = useState<Omit<
    ActiveSuggestion,
    "rewritten"
  > | null>(null);
  const [aiLoading, setAiLoading] = useState<RewriteIntent | null>(null);
  const [grammarLoading, setGrammarLoading] = useState(false);
  // Last auto-check failure, shown in the Grammar tab instead of a
  // misleading "Looks clean." (no toast: auto-checks run constantly).
  const [grammarError, setGrammarError] = useState<string | null>(null);
  const [grammarIssues, setGrammarIssues] = useState<GrammarIssue[] | null>(
    null,
  );
  // Panel open + active tab live in the Zustand UI store so they
  // persist across navigation and document switches. Read individual
  // slices instead of the whole store to avoid re-rendering on every
  // unrelated UI-state change.
  const panelOpen = useUIStore((s) => s.editorPanelOpen);
  const setPanelOpen = useUIStore((s) => s.setEditorPanelOpen);
  const panelTab = useUIStore((s) => s.editorPanelTab);
  const setPanelTab = useUIStore((s) => s.setEditorPanelTab);
  const focusMode = useUIStore((s) => s.focusMode);
  const toggleFocusMode = useUIStore((s) => s.toggleFocusMode);
  const setFocusMode = useUIStore((s) => s.setFocusMode);
  const ribbonVisible = useUIStore((s) => s.ribbonVisible);
  const setRibbonVisible = useUIStore((s) => s.setRibbonVisible);
  // Focus mode belongs to the editor: leaving it (All documents, the
  // sidebar, back button) must bring the app chrome back.
  useEffect(() => () => setFocusMode(false), [setFocusMode]);
  const wordCountGoal = useUIStore(
    (s) => s.wordCountGoals[String(docId)] ?? null,
  );
  const setWordCountGoal = useUIStore((s) => s.setWordCountGoal);
  const citationStyle = useUIStore(
    (s) => s.citationStyles[String(docId)] ?? "apa",
  );
  const setCitationStyle = useUIStore((s) => s.setCitationStyle);
  const [hasSelection, setHasSelection] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [savingVersion, setSavingVersion] = useState(false);
  const [restoringVersionId, setRestoringVersionId] =
    useState<Id<"versions"> | null>(null);
  const [pendingRestoreId, setPendingRestoreId] =
    useState<Id<"versions"> | null>(null);
  const [previewingVersionId, setPreviewingVersionId] =
    useState<Id<"versions"> | null>(null);
  const [previewContent, setPreviewContent] = useState<{
    title: string;
    html: string;
    text: string;
  } | null>(null);
  const [previewMode, setPreviewMode] = useState<"formatted" | "diff">(
    "formatted",
  );
  const [findOpen, setFindOpen] = useState(false);
  const initialized = useRef(false);
  const lastCheckedTextRef = useRef<string>("");
  const grammarLoadingRef = useRef(false);

  // Fetch the caller's plan so we can right-size the auto-check payload
  // (Free tops out at 1000 chars — sending the whole doc would 400 and
  // silently blank the panel).
  const usage = useQuery(api.users.myUsage, {
    // Client clock (queries can't read it); hourly tick is plenty for
    // the month key.
    now: useNow(3_600_000),
  });
  const maxInputChars = usage?.maxInputChars ?? 1000;

  // Workspace-level AI instructions: surface a badge in the editor
  // header so members see when workspace admins have shaped the AI
  // output for the whole workspace. Fetches the caller's workspace
  // list (cached across editor loads) and resolves via doc.workspaceId.
  const workspaces = useQuery(api.workspaces.listMine);
  const workspaceSystemPrompt = (() => {
    if (!doc?.workspaceId || !workspaces) return null;
    const w = workspaces.find((w) => w._id === doc.workspaceId);
    return w?.systemPrompt ?? null;
  })();

  // Version history data + mutations. `versions.list` is reactive so
  // the History tab stays in sync as autosnapshots land. `fetchVersion`
  // is a one-shot query action for the preview panel.
  // Skipped until the doc is readable: versions.list throws "Not
  // authorized" on someone else's doc, which crashed the page before
  // the "Document not found" state below could render.
  const versions = useQuery(
    api.versions.list,
    doc ? { documentId: docId } : "skip",
  );
  const createSnapshot = useMutation(api.versions.createSnapshot);
  const restoreVersion = useMutation(api.versions.restore);
  const convex = useConvex();
  const fetchVersion = useCallback(
    (args: { versionId: Id<"versions"> }) =>
      convex.query(api.versions.get, args),
    [convex],
  );

  const editor = useEditor(
    {
    // StarterKit v3 already bundles Link + Underline — we configure them
    // through StarterKit.configure({ link: {...} }) instead of registering
    // separately, to avoid the "duplicate extension name" warning that
    // would otherwise drop our config silently.
    extensions: [...EDITOR_EXTENSIONS, ...collabExtensions],
    content: sync.initialContent ?? undefined,
    // Tiptap 3 requires this flag for SSR-safe hydration.
    immediatelyRender: false,
    editorProps: {
      attributes: {
        // `sv-editor-root` lets callers scope DOM queries to the
        // LIVE editor node (vs. the version-preview clone that also
        // renders `.ProseMirror` via dangerouslySetInnerHTML).
        // Comment focus + footnote jumps use it to avoid stealing
        // scroll targets from a stale preview.
        class:
          "prose prose-neutral max-w-none min-h-[60vh] focus:outline-none px-8 py-10 text-lg leading-8 sv-editor-root " +
          "prose-headings:tracking-tight prose-a:text-primary " +
          "prose-table:my-4 " +
          "[&_table]:w-full [&_table]:border-collapse " +
          "[&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:px-2 [&_th]:py-1 [&_th]:text-left " +
          "[&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1",
      },
    },
  },
    // Rebuilt once the synced copy loads (and per document).
    [collabExtensions],
  );

  // Hand other people's cursors to the CollabCursors plugin.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !remoteCursors) return;
    editor.view.dispatch(editor.state.tr.setMeta(collabCursorsKey, remoteCursors));
  }, [editor, remoteCursors]);

  // Live plain-text extract for the Stats tab. We select the doc
  // reference (not the text!) so `useEditorState` only re-renders when
  // the doc actually mutates — selection changes leave doc identity
  // intact and don't force a full-doc walk on every arrow key. The
  // text is derived via useMemo keyed on the doc identity.
  const currentDoc = useEditorState({
    editor,
    selector: (ctx) => ctx.editor?.state.doc ?? null,
    equalityFn: (a, b) => a === b,
  });
  const documentText = useMemo(
    () => currentDoc?.textContent ?? "",
    [currentDoc],
  );

  // Outline (heading TOC) derived from the same doc reference. Walk
  // the top-level content, collect any `heading` nodes plus their
  // absolute ProseMirror position so the sidebar can jump the editor
  // viewport on click.
  const outlineEntries = useMemo<OutlineEntry[]>(() => {
    if (!currentDoc) return [];
    const entries: OutlineEntry[] = [];
    currentDoc.descendants((node, pos) => {
      if (node.type.name !== "heading") return true;
      const level = Math.max(
        1,
        Math.min(6, (node.attrs?.level as number) ?? 1),
      );
      entries.push({ pos, level, text: node.textContent });
      // Don't descend into heading children — a heading can't nest.
      return false;
    });
    return entries;
  }, [currentDoc]);

  const onJumpToHeading = useCallback(
    (pos: number) => {
      if (!editor) return;
      const size = editor.state.doc.content.size;
      const safe = Math.min(Math.max(0, pos + 1), size);
      editor
        .chain()
        .focus()
        .setTextSelection(safe)
        .scrollIntoView()
        .run();
    },
    [editor],
  );

  // Live set of comment thread ids anchored in the current doc.
  // The Comments sidebar uses this to render an "orphaned" indicator
  // for threads whose underlying text has since been deleted.
  const liveCommentThreadIds = useMemo(
    () => liveMarkIds(currentDoc, "comment", "threadId"),
    [currentDoc],
  );
  // Same for claims: a claim whose text was deleted drops off the list.
  const liveClaimIds = useMemo(
    () => liveMarkIds(currentDoc, "claim", "claimId"),
    [currentDoc],
  );
  // Claims + support status for the margin notes (the Claims panel
  // runs the same query; Convex shares the subscription).
  const claimRows = useQuery(
    api.claims.listForDocument,
    doc ? { documentId: docId } : "skip",
  );
  const marginClaims = useMemo(
    () =>
      (claimRows ?? [])
        .filter((c) => liveClaimIds.has(c._id))
        .map((c) => ({
          _id: c._id,
          supported: c.evidence.some((e) => e.role === "supporting"),
        })),
    [claimRows, liveClaimIds],
  );
  const editorCardRef = useRef<HTMLDivElement>(null);

  // Collect every unique mention userId currently anchored in the
  // doc. The debounced effect below diffs this against the last-
  // sent set and fires `notifyMentions` when new users appear —
  // that mutation dedupes per (target, document, actor) so users
  // don't get pinged twice for the same doc.
  const currentMentionIds = useMemo(() => {
    const ids = new Set<string>();
    if (!currentDoc) return ids;
    currentDoc.descendants((node) => {
      if (node.type.name === "mention") {
        const id = String(node.attrs.userId ?? "");
        if (id) ids.add(id);
      }
      return true;
    });
    return ids;
  }, [currentDoc]);

  // Ping `notifyMentions` when the mention set changes. The server
  // is the authority — it re-parses contentJson to find real
  // mentions and enforces workspace membership. This effect just
  // debounces the ping so a rapid burst of edits (paste, undo/redo,
  // autocomplete) produces at most one round-trip per 1.5s.
  //
  // The `lastNotified` ref caches "we've already told the server
  // about these ids in this session" purely as a local optimisation
  // to skip the network call when nothing changed. Capped at 500
  // entries — after that we FIFO out the oldest so the ref can't
  // grow unbounded over a multi-day session.
  const lastNotifiedMentionsRef = useRef<string[]>([]);
  useEffect(() => {
    if (currentMentionIds.size === 0) return;
    const known = new Set(lastNotifiedMentionsRef.current);
    const fresh = Array.from(currentMentionIds).filter((id) => !known.has(id));
    if (fresh.length === 0) return;
    const t = setTimeout(() => {
      const ref = lastNotifiedMentionsRef.current;
      for (const id of fresh) ref.push(id);
      // FIFO cap so a session that sees thousands of unique
      // mentions doesn't retain them all in memory.
      if (ref.length > 500) ref.splice(0, ref.length - 500);
      void notifyMentions({ documentId: docId });
    }, 1500);
    return () => clearTimeout(t);
  }, [currentMentionIds, docId, notifyMentions]);

  // Saves still on the wire; a reload/close would kill them, so the
  // beforeunload handler below warns while this is non-zero.
  const savesInFlight = useRef(0);
  const persist = useCallback(
    async (patch: { title?: string; contentJson?: string }) => {
      const backoffMs = [500, 1000, 2000];
      let lastError: unknown = null;
      savesInFlight.current++;
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            setSaveStatus(attempt === 0 ? "saving" : "retrying");
            await updateContent({ id: docId, ...patch });
            setSaveStatus("saved");
            return;
          } catch (err) {
            lastError = err;
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, backoffMs[attempt]));
            }
          }
        }
      } finally {
        savesInFlight.current--;
      }
      setSaveStatus("error");
      toast.error(
        `Save failed after 3 attempts: ${errorMessage(lastError, "unknown error")}`,
      );
    },
    [docId, updateContent],
  );

  const debouncedSaveTitle = useDebouncedCallback(
    (nextTitle: string) => void persist({ title: nextTitle }),
    500,
  );

  // Follow title changes made elsewhere (other tabs, collaborators),
  // unless the local user has an unsaved edit pending.
  const [serverTitle, setServerTitle] = useState<string>();
  if (doc && doc.title !== serverTitle) {
    setServerTitle(doc.title);
    if (!debouncedSaveTitle.pending()) setTitle(doc.title);
  }

  // Never drop a pending autosave: flush on unmount, on doc switch
  // (cleanup runs before the debouncers pick up the new docId's
  // `persist`), and when the tab is being hidden/closed. A reload/close
  // can kill the mutation mid-flight, so while a title save is pending
  // or in flight, beforeunload also asks "Leave site?" (like
  // prosemirror-sync's warnOnUnsyncedClose does for content).
  useEffect(() => {
    const flush = () => {
      debouncedSaveTitle.flush();
    };
    const guard = (e: BeforeUnloadEvent) => {
      const unsaved = debouncedSaveTitle.pending() || savesInFlight.current > 0;
      flush();
      if (unsaved) {
        e.preventDefault();
        e.returnValue = ""; // older Chrome/Edge (<119) ignore preventDefault
      }
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", guard);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", guard);
      flush();
    };
  }, [docId, debouncedSaveTitle]);

  const runGrammarCheck = useCallback(async () => {
    if (!editor) return;
    if (grammarLoadingRef.current) return;
    const fullText = editor.state.doc.textBetween(
      0,
      editor.state.doc.content.size,
      "\n\n",
    );
    if (fullText.trim().length < 5) {
      setTruncated(false);
      return;
    }
    // Right-size for the caller's plan. If the doc is longer than the
    // plan allows in one request, send a tail window (the piece the user
    // is most likely editing) and flag it so the panel can say so.
    const overLimit = fullText.length > maxInputChars;
    const text = overLimit
      ? fullText.slice(fullText.length - maxInputChars)
      : fullText;
    if (text === lastCheckedTextRef.current) return;
    grammarLoadingRef.current = true;
    setGrammarLoading(true);
    setTruncated(overLimit);
    try {
      const res = await checkGrammar({ text, documentId: docId });
      lastCheckedTextRef.current = text;
      setGrammarIssues(res.issues);
      setGrammarError(null);
    } catch (err) {
      setGrammarError(errorMessage(err, "Grammar check failed."));
    } finally {
      grammarLoadingRef.current = false;
      setGrammarLoading(false);
    }
  }, [editor, checkGrammar, maxInputChars, docId]);

  const debouncedAutoCheck = useDebouncedCallback(
    () => void runGrammarCheck(),
    1200,
  );

  // Role gates. Viewers get a read-only editor with mutation controls
  // hidden; editors and admins get the full write surface.
  const canEdit =
    doc !== null && doc !== undefined &&
    (doc.role === "editor" || doc.role === "admin");

  // Reset the "initial content loaded" flag whenever the docId
  // changes so navigating between documents re-seeds the editor.
  // Without this, the ref carries state from the previous document
  // and the new one boots empty.
  useEffect(() => {
    initialized.current = false;
  }, [docId]);

  // If the URL landed here with `#thread=<id>`, open the Comments
  // tab so the user goes straight to the conversation the
  // notification pointed at. The CommentsTab itself handles scroll-
  // into-view for the anchored mark.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash.startsWith("#thread=")) return;
    setPanelOpen(true);
    setPanelTab("comments");
  }, [setPanelOpen, setPanelTab]);

  // A document opened for the first time since sync existed has no
  // synced copy yet: the first editor seeds it from `contentJson`.
  // (Viewers can't; they see `contentJson` read-only until then.)
  const syncCreate = "create" in sync ? sync.create : null;
  const seedJson = canEdit ? doc?.contentJson : undefined;
  useEffect(() => {
    if (!syncCreate || seedJson === undefined) return;
    void syncCreate(parseDocJson(seedJson)).catch((err) =>
      console.error("Could not start document sync", err),
    );
  }, [syncCreate, seedJson]);

  // Load document once; kick off an initial suggestion pass only if
  // the panel is showing grammar (no point burning quota to fill a
  // hidden tab). A synced editor already holds the latest content, so
  // `contentJson` only fills the placeholder editor shown before that.
  useEffect(() => {
    if (!editor || !doc || initialized.current) return;
    initialized.current = true;
    if (sync.extension === null) {
      editor.commands.setContent(parseDocJson(doc.contentJson), {
        emitUpdate: false,
      });
    }
    if (panelOpen && panelTab === "grammar") debouncedAutoCheck();
  }, [editor, doc, debouncedAutoCheck, panelOpen, panelTab, sync.extension]);

  // A sync error may be followed by a successful sync without a new
  // transaction (e.g. a failed snapshot), so re-check until confirmed.
  useEffect(() => {
    // sendableSteps throws on an editor without the collab plugin.
    if (!syncError || !editor || !sync.extension) return;
    const t = setInterval(() => {
      if (!editor.isDestroyed && sendableSteps(editor.state) === null) {
        setSyncError(false);
      }
    }, 3000);
    return () => clearInterval(t);
  }, [syncError, editor, sync.extension]);

  // Toggle the underlying editor's editable state whenever the role
  // resolves. Runs after the load-content effect so the initial
  // hydration lands regardless of role, but subsequent edits are
  // blocked at the ProseMirror level for viewers.
  useEffect(() => {
    if (!editor) return;
    // Read-only until the synced copy is live: edits made before that
    // would be lost when the editor is rebuilt around it.
    editor.setEditable(canEdit && sync.extension !== null);
  }, [editor, canEdit, sync.extension]);

  // Debounced autosave + auto-check on every edit. The auto-check is
  // gated on the panel being open on the grammar tab — otherwise we'd
  // hammer the AI provider (and burn Free-plan quota) filling a panel
  // no one is looking at.
  //
  // Panel state is read via a ref rather than a dep so opening or
  // switching tabs doesn't re-bind the Tiptap `update` handler.
  const panelStateRef = useRef({ panelOpen, panelTab });
  useEffect(() => {
    panelStateRef.current = { panelOpen, panelTab };
  }, [panelOpen, panelTab]);
  useEffect(() => {
    if (!editor) return;
    const handler = () => {
      const { panelOpen: openNow, panelTab: tabNow } = panelStateRef.current;
      if (openNow && tabNow === "grammar") debouncedAutoCheck();
    };
    editor.on("update", handler);
    return () => {
      editor.off("update", handler);
    };
  }, [editor, debouncedAutoCheck]);

  // Kick a check when the user opens/switches to the grammar tab so
  // they see current suggestions instead of a stale (or empty) panel.
  // Deferred to next tick so the setState calls inside runGrammarCheck
  // don't cascade renders during this effect's commit phase.
  useEffect(() => {
    if (!editor) return;
    if (!panelOpen || panelTab !== "grammar") return;
    const id = setTimeout(() => {
      void runGrammarCheck();
    }, 0);
    return () => clearTimeout(id);
  }, [editor, panelOpen, panelTab, runGrammarCheck]);

  // Track whether the user has a selection so the AI tab can enable
  // its buttons only when there's something to rewrite.
  useEffect(() => {
    if (!editor) return;
    const handler = () => {
      const { from, to } = editor.state.selection;
      setHasSelection(from !== to);
    };
    editor.on("selectionUpdate", handler);
    return () => {
      editor.off("selectionUpdate", handler);
    };
  }, [editor]);


  // Keyboard shortcuts. Held at the window level (not the editor) so
  // they work even when focus is outside the ProseMirror instance.
  // - Escape                exits focus mode (escape hatch)
  // - Ctrl/Cmd + \          toggles the suggestions panel
  // - Ctrl/Cmd + Shift + F  toggles focus mode
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape" && focusMode) {
        e.preventDefault();
        toggleFocusMode();
        return;
      }
      if (mod && e.key === "\\") {
        e.preventDefault();
        setPanelOpen(!panelOpen);
        return;
      }
      if (mod && e.shiftKey && (e.key === "F" || e.key === "f")) {
        e.preventDefault();
        toggleFocusMode();
        return;
      }
      // Ctrl/Cmd + F opens Find & Replace, but ONLY when focus is
      // inside the editor — otherwise we'd hijack the browser's
      // native Find on every page that happens to render a doc, with
      // no reliable escape hatch (Cmd+Shift+G is Find-Next, not
      // Find-Open, on both Chrome and Safari).
      if (mod && !e.shiftKey && !e.altKey && (e.key === "f" || e.key === "F")) {
        if (editor?.isFocused) {
          e.preventDefault();
          setFindOpen(true);
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [editor, focusMode, panelOpen, setPanelOpen, toggleFocusMode]);

  const onDelete = async () => {
    if (!window.confirm("Delete this document? This can't be undone.")) return;
    try {
      await remove({ id: docId });
      router.replace("/dashboard/documents");
    } catch (err) {
      toast.error(errorMessage(err, "Delete failed."));
    }
  };

  /**
   * Export the current document. Uses browser download of a Blob so
   * we don't need a round-trip to Convex. DOCX / PDF need a heavier
   * server-side conversion pipeline — deferred to a follow-up.
   */
  const onExport = async (
    format: "html" | "markdown" | "text" | "docx" | "pdf",
  ) => {
    if (!editor) return;
    const filename =
      (title.trim() || "Untitled").replace(/[^\w\s-]/g, "").replace(/\s+/g, "-") ||
      "document";

    // DOCX + PDF exit early via their own code paths.
    if (format === "docx") {
      const t = toast.loading("Building DOCX…");
      try {
        const { fileName, base64, imageCount } = await exportDocxAction({
          documentId: docId,
        });
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        triggerDownload(blob, fileName);
        toast.success("Exported as DOCX.", { id: t });
        // The translator can't inline image binaries yet — surface
        // the placeholder note once so users aren't surprised when
        // they open the file and see `[Image: alt — url]` runs.
        if (imageCount > 0) {
          toast.info(
            `${imageCount} image${imageCount === 1 ? "" : "s"} rendered as placeholder text — inline image support arrives in a follow-up.`,
          );
        }
      } catch (err) {
        toast.error(errorMessage(err, "DOCX export failed."), {
          id: t,
        });
      }
      return;
    }
    if (format === "pdf") {
      // The PDF exporter needs the live editor DOM (to copy computed
      // styles onto the clone) — bail early if the ProseMirror root
      // isn't in the tree yet, which can happen if the user hits
      // export before the editor mounts on a slow connection.
      const proseMirror = document.querySelector<HTMLElement>(".ProseMirror");
      if (!proseMirror) {
        toast.error("Editor isn't ready yet — try again in a moment.");
        return;
      }
      const t = toast.loading("Building PDF…");
      try {
        // Lazy-load so the ~600 kB pdf/canvas bundle doesn't ship on
        // every editor mount.
        const { exportEditorToPdf } = await import("@/lib/export-pdf");
        const docAttrs = editor.state.doc.attrs;
        const { watermarkDropped } = await exportEditorToPdf({
          title: title || filename,
          editorRoot: proseMirror,
          fileName: `${filename}.pdf`,
          header: String(docAttrs.headerText ?? ""),
          footer: String(docAttrs.footerText ?? ""),
          watermark: String(docAttrs.watermark ?? ""),
          paperSize: String(docAttrs.paperSize ?? "Letter") as
            | "Letter"
            | "A4"
            | "Legal"
            | "A5",
          orientation: String(docAttrs.orientation ?? "portrait") as
            | "portrait"
            | "landscape",
        });
        toast.success("Exported as PDF.", { id: t });
        if (watermarkDropped) {
          toast.info(
            "Watermark couldn't be drawn in this PDF (jsPDF graphics-state API unavailable).",
          );
        }
      } catch (err) {
        toast.error(errorMessage(err, "PDF export failed."), {
          id: t,
        });
      }
      return;
    }

    let content = "";
    let mime = "text/plain";
    let ext = "txt";
    if (format === "html") {
      const html = editor.getHTML();
      content = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title || filename)}</title></head><body>${html}</body></html>`;
      mime = "text/html";
      ext = "html";
    } else if (format === "markdown") {
      content = htmlToMarkdown(editor.getHTML());
      mime = "text/markdown";
      ext = "md";
    } else {
      content = editor.getText();
      mime = "text/plain";
      ext = "txt";
    }
    const blob = new Blob([content], { type: `${mime};charset=utf-8` });
    triggerDownload(blob, `${filename}.${ext}`);
    toast.success(`Exported as ${ext.toUpperCase()}.`);
  };

  const onPrint = () => {
    if (typeof window !== "undefined") window.print();
  };

  /**
   * Kick off a browser file download for a given Blob. Extracted so
   * DOCX + PDF + text exports share one code path (create link, click,
   * revoke URL) without accumulating tiny per-format duplicates.
   */
  function triggerDownload(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const runAiOnSelection = async (intent: RewriteIntent, hint?: string) => {
    if (!editor) return;
    if (!canEdit) {
      toast.error("You have read-only access to this document.");
      return;
    }

    // Plan gate: catch it client-side with a friendly toast + upgrade
    // link before we fan out to the server. The server-side quota
    // check in ai/quota.ts is the authoritative guard; this just
    // spares users the confusing "unavailable" error message.
    if (
      usage?.allowedIntents !== undefined &&
      !usage.allowedIntents.includes(intent)
    ) {
      toast.error(
        `"${intent}" isn't on your ${usage.planName ?? "current"} plan.`,
        {
          action: {
            label: "Upgrade",
            onClick: () => router.push("/dashboard/subscription"),
          },
        },
      );
      return;
    }

    // "continue" is special: it doesn't need a selection. Take the
    // last ~2000 chars leading up to the cursor as the seed so the
    // model can produce a natural continuation, and insert the
    // generated text at the current cursor (not replacing anything).
    //
    // Generation intents (introduction/conclusion/title/abstract)
    // consume the WHOLE document as context. Placement is opinionated:
    //   introduction / abstract → top of the document
    //   conclusion              → end of the document
    //   title                   → replaces the title field, NOT body
    // We deliberately don't insert at the cursor because dropping a
    // paragraph mid-heading (or mid-list) produces garbled output.
    let from: number;
    let to: number;
    let text: string;
    const isGeneration =
      intent === "introduction" ||
      intent === "conclusion" ||
      intent === "title" ||
      intent === "abstract";
    if (intent === "continue") {
      const cursor = editor.state.selection.to;
      const docStart = Math.max(0, cursor - 2000);
      text = editor.state.doc.textBetween(docStart, cursor, "\n\n");
      if (text.trim().length === 0) {
        toast.error("Write at least a sentence before continuing.");
        return;
      }
      from = cursor;
      to = cursor;
    } else if (isGeneration) {
      // Whole-document context. Truncate to the plan's max input
      // budget on the client so the user sees a friendly warning
      // BEFORE we round-trip to the server for a 400.
      const fullText = editor.state.doc.textBetween(
        0,
        editor.state.doc.content.size,
        "\n\n",
      );
      if (fullText.trim().length < 50) {
        toast.error("Write at least a paragraph before generating.");
        return;
      }
      const cap = maxInputChars;
      if (fullText.length > cap) {
        text = fullText.slice(0, cap);
        toast.info(
          `Document truncated to ${cap.toLocaleString()} chars for your plan — generation sees the first portion only.`,
        );
      } else {
        text = fullText;
      }
      const docSize = editor.state.doc.content.size;
      const cursor =
        intent === "conclusion" ? docSize : Math.min(1, docSize);
      from = cursor;
      to = cursor;
    } else {
      const sel = editor.state.selection;
      if (sel.from === sel.to) {
        toast.error("Select some text first.");
        return;
      }
      text = editor.state.doc.textBetween(sel.from, sel.to, "\n\n");
      if (!text.trim()) {
        toast.error("Select some text first.");
        return;
      }
      from = sel.from;
      to = sel.to;
    }

    setAiLoading(intent);
    setPanelOpen(true);
    setPanelTab("ai");
    // Title generation short-circuits the Accept/Reject suggestion
    // panel — the result is a single line, and users expect it to
    // replace the title field directly. Run the stream but don't
    // stage a body insertion.
    if (intent === "title") {
      try {
        await streamingRewrite.run({ text, intent, hint, documentId: docId });
        if (streamingRewrite.status.kind === "done") {
          const generated = streamingRewrite.status.text.trim();
          if (generated) {
            setTitle(generated);
            void persist({ title: generated });
            toast.success("Title updated.");
          }
        } else if (streamingRewrite.status.kind === "error") {
          toast.error(streamingRewrite.status.message);
        }
      } finally {
        setAiLoading(null);
      }
      return;
    }
    // Seed the anchoring metadata (from/to/original); the rewritten
    // string comes from the streaming hook and updates live below.
    setSuggestionSeed({ intent, original: text, from, to });
    await streamingRewrite.run({ text, intent, hint, documentId: docId });
    // If the stream ended without a seed reset (i.e. the user didn't
    // Accept/Reject mid-stream) we can safely clear the loading flag.
    setAiLoading(null);
    if (streamingRewrite.status.kind === "error") {
      toast.error(streamingRewrite.status.message);
      setSuggestionSeed(null);
    }
  };

  const onInsertImage = async (file: File) => {
    if (!editor || !canEdit) return;
    try {
      const url = await generateImageUploadUrl({ documentId: docId });
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!res.ok) throw new Error(`Upload failed (${res.status})`);
      const { storageId } = (await res.json()) as { storageId: string };
      const { url: imageUrl } = await saveEditorImage({
        documentId: docId,
        storageId: storageId as unknown as Id<"_storage">,
        contentType: file.type,
        size: file.size,
      });
      editor
        .chain()
        .focus()
        .setImage({ src: imageUrl, alt: file.name })
        .run();
      toast.success(`Inserted ${file.name}`);
    } catch (err) {
      toast.error(errorMessage(err, "Image upload failed."));
    }
  };

  const onImportDocxFile = async (file: File) => {
    if (!editor || !canEdit) return;
    const t = toast.loading(`Importing ${file.name}…`);
    try {
      // Upload the .docx into Convex storage, run mammoth on the
      // server, then splice the resulting Tiptap JSON into the
      // editor. We deliberately *replace* the current content — the
      // user's expectation is "open this .docx", not "merge it".
      const {
        json,
        title: importedTitle,
        warnings,
      } = await convertDocx(file, generateImportUploadUrl, importDocxAction);
      const parsed = JSON.parse(json);
      // ProseMirror will throw a friendly-ish error if the imported
      // tree is schema-invalid — guard the setContent call so a bad
      // import surfaces as a toast instead of crashing the editor.
      try {
        editor.commands.setContent(parsed, { emitUpdate: false });
      } catch (err) {
        throw new Error(
          `Imported document didn't fit the editor schema: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Persist explicitly rather than relying on the debounced
      // autosave — emitUpdate: false skips the debounce path so
      // without this the imported content wouldn't hit the server
      // until the user typed a stray keystroke. Merge the title in
      // the same call so the two writes commit as one mutation.
      const newTitle = importedTitle && !title.trim() ? importedTitle : title;
      if (newTitle !== title) setTitle(newTitle);
      await persist({
        title: newTitle,
        contentJson: JSON.stringify(editor.getJSON()),
      });
      toast.success("Imported.", { id: t });
      if (warnings.length > 0) {
        toast.info(
          `Import notes (${warnings.length}): ${warnings.slice(0, 2).join(" · ")}${warnings.length > 2 ? "…" : ""}`,
        );
      }
    } catch (err) {
      toast.error(errorMessage(err, "Import failed."), {
        id: t,
      });
    }
  };

  // Live-derive the suggestion pane's content from the stream. When
  // done, prefer the final text (which has finalized token counts);
  // during streaming, show partial tokens; when idle/error, no panel.
  const done =
    streamingRewrite.status.kind === "done" ? streamingRewrite.status : null;
  const suggestion: ActiveSuggestion | null =
    suggestionSeed === null
      ? null
      : {
          ...suggestionSeed,
          rewritten: done?.text ?? streamingRewrite.partial,
          requestId: done?.requestId,
        };

  // Feedback on the delivered suggestion (admin analytics). Best
  // effort: a failed write must never get in the user's way.
  const sendFeedback = (
    fields: { outcome?: "accepted" | "rejected"; rating?: "up" | "down" },
  ) => {
    if (suggestion?.requestId) {
      void recordFeedback({ requestId: suggestion.requestId, ...fields }).catch(
        () => {},
      );
    }
  };

  const acceptSuggestion = () => {
    if (!editor || !suggestion) return;
    // Continue: insert at the CURRENT cursor position, not the position
    // captured when the user clicked the button. Otherwise text the
    // user typed during the stream ends up behind the continuation.
    // For rewrites (from !== to), the recorded range is the original
    // selection to replace — use it verbatim.
    const isContinue = suggestion.intent === "continue";
    const from = isContinue ? editor.state.selection.to : suggestion.from;
    const to = isContinue ? editor.state.selection.to : suggestion.to;
    editor
      .chain()
      .focus()
      .setTextSelection({ from, to })
      .insertContent(suggestion.rewritten)
      .run();
    sendFeedback({ outcome: "accepted" });
    setSuggestionSeed(null);
  };

  const applyIssue = (issue: GrammarIssue) => {
    if (!editor || !grammarIssues) return;
    const text = editor.state.doc.textBetween(
      0,
      editor.state.doc.content.size,
      "\n\n",
    );
    // Sequential match: if the same phrase appears N times, walk the
    // issue list from the top and consume matches left-to-right so the
    // Nth "the the" issue replaces the Nth occurrence, not always the
    // first one.
    const priorSameOriginal = grammarIssues
      .slice(0, grammarIssues.indexOf(issue))
      .filter((i) => i.original === issue.original).length;
    let searchFrom = 0;
    let idx = -1;
    for (let n = 0; n <= priorSameOriginal; n++) {
      idx = text.indexOf(issue.original, searchFrom);
      if (idx < 0) break;
      searchFrom = idx + issue.original.length;
    }
    if (idx < 0) {
      toast.error("Can't locate that text anymore. It may have been edited.");
      setGrammarIssues((prev) =>
        prev ? prev.filter((i) => i !== issue) : prev,
      );
      return;
    }
    const from = findPositionForTextOffset(editor.state.doc, idx);
    const to = from + issue.original.length;
    // Preserve marks: read whatever marks sit at the target position
    // (bold, italic, link, etc.) and re-apply them to the replacement
    // text so a fix doesn't strip formatting.
    const $from = editor.state.doc.resolve(from);
    const marks = $from.marks().map((m) => ({
      type: m.type.name,
      attrs: m.attrs,
    }));
    editor
      .chain()
      .focus()
      .setTextSelection({ from, to })
      .insertContent(
        marks.length > 0
          ? { type: "text", text: issue.suggestion, marks }
          : issue.suggestion,
      )
      .run();
    setGrammarIssues((prev) => (prev ? prev.filter((i) => i !== issue) : prev));
  };

  const dismissIssue = (issue: GrammarIssue) => {
    setGrammarIssues((prev) => (prev ? prev.filter((i) => i !== issue) : prev));
  };

  const onSaveVersion = async (label?: string) => {
    if (!canEdit) {
      toast.error("You have read-only access to this document.");
      return;
    }
    setSavingVersion(true);
    try {
      // Cancel any pending debounced autosave, then flush the current
      // editor state synchronously so the snapshot captures exactly
      // what the user sees. If the flush fails, DON'T snapshot —
      // otherwise the version row would hold the server's stale
      // content while the user thinks they saved what's on-screen.
      if (editor) {
        debouncedSaveTitle.cancel();
        const json = JSON.stringify(editor.getJSON());
        await updateContent({ id: docId, contentJson: json, title });
      }
      await createSnapshot({ documentId: docId, ...(label ? { label } : {}) });
      toast.success(label ? `Saved "${label}".` : "Version saved.");
    } catch (err) {
      toast.error(errorMessage(err, "Save failed."));
    } finally {
      setSavingVersion(false);
    }
  };

  const requestRestore = (versionId: Id<"versions">) => {
    if (!canEdit) {
      toast.error("You have read-only access to this document.");
      return;
    }
    setPendingRestoreId(versionId);
  };

  const confirmRestore = async () => {
    const versionId = pendingRestoreId;
    if (!versionId) return;
    setPendingRestoreId(null);
    setRestoringVersionId(versionId);
    try {
      // Cancel any in-flight autosave so it can't clobber the
      // restored content 800ms later. Also cancel the auto grammar
      // check — the restored content will trigger a fresh one on
      // load and we don't want a stale request in flight.
      debouncedSaveTitle.cancel();
      debouncedAutoCheck.cancel();
      await restoreVersion({ versionId });
      // Rehydrate the editor directly from the version's saved
      // content instead of waiting for the reactive `doc` query to
      // trigger the load-content effect (which had a race window
      // where `initialized.current = false` might run AFTER the
      // effect had already fired with the new doc). Fetching the
      // version explicitly guarantees we're rendering exactly what
      // the user restored to.
      const version = await fetchVersion({ versionId });
      if (version !== null && editor) {
        setTitle(version.title);
        try {
          editor.commands.setContent(JSON.parse(version.contentJson), {
            emitUpdate: false,
          });
        } catch {
          editor.commands.setContent(
            { type: "doc", content: [{ type: "paragraph" }] },
            { emitUpdate: false },
          );
        }
      }
      // Clear stale state: pending AI rewrite (whose from/to now
      // point at nonsense positions in the restored doc), cached
      // grammar text, and any expanded preview.
      setSuggestionSeed(null);
      setAiLoading(null);
      lastCheckedTextRef.current = "";
      setGrammarIssues(null);
      setPreviewingVersionId(null);
      setPreviewContent(null);
      toast.success("Version restored.");
    } catch (err) {
      toast.error(errorMessage(err, "Restore failed."));
    } finally {
      setRestoringVersionId(null);
    }
  };

  const onPreviewVersion = async (versionId: Id<"versions">) => {
    // Clicking the same row again collapses the preview.
    if (previewingVersionId === versionId) {
      setPreviewingVersionId(null);
      setPreviewContent(null);
      return;
    }
    setPreviewingVersionId(versionId);
    setPreviewContent(null);
    setPreviewMode("formatted");
    try {
      const v = await fetchVersion({ versionId });
      if (v === null) {
        toast.error("Version not found.");
        setPreviewingVersionId(null);
        return;
      }
      // Render formatted HTML using the same extension set the editor
      // uses so the preview matches what the doc actually looks like.
      // Fall back to plain text if the JSON is malformed (e.g. from a
      // pre-v3 snapshot that couldn't parse).
      let html = "";
      try {
        html = generateHTML(JSON.parse(v.contentJson), EDITOR_EXTENSIONS);
      } catch {
        html = `<p>${escapeHtml(extractPlainText(v.contentJson))}</p>`;
      }
      setPreviewContent({
        title: v.title,
        html,
        text: extractPlainText(v.contentJson),
      });
    } catch (err) {
      toast.error(errorMessage(err, "Preview failed."));
      setPreviewingVersionId(null);
    }
  };

  /**
   * Compute a word-level diff between the currently-loaded version
   * (in `previewContent.text`) and what's in the live editor. Returned
   * as an array of change chunks so the panel can render each with
   * the right color: green add, red strike-through remove, neutral
   * equal. Memoized on inputs so scrolling doesn't recompute.
   */
  const diffChunks = useMemo(() => {
    if (!editor || previewContent === null) return null;
    const currentText = editor.state.doc.textBetween(
      0,
      editor.state.doc.content.size,
      "\n\n",
    );
    return diffWordsWithSpace(previewContent.text, currentText);
  }, [editor, previewContent]);

  if (doc === undefined) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading document…
      </div>
    );
  }
  if (doc === null) {
    return (
      <div className="rounded-2xl border border-border bg-card p-8 text-center">
        <p className="font-semibold">Document not found</p>
        <p className="mt-2 text-sm text-muted-foreground">
          It may have been deleted, or it belongs to another account.
        </p>
        <Link
          href="/dashboard/documents"
          className="mt-6 inline-flex text-sm font-semibold text-primary hover:underline"
        >
          Back to documents
        </Link>
      </div>
    );
  }

  // Tag the selected text as a claim: create the row, then the mark.
  const markClaimAt = async (from: number, to: number) => {
    if (!editor || !canEdit) return;
    const text = editor.state.doc.textBetween(from, to, " ");
    try {
      const claimId = await createClaim({ documentId: docId, text });
      editor.chain().focus().setTextSelection({ from, to }).setClaim(claimId).run();
    } catch (err) {
      toast.error(errorMessage(err, "Could not mark the claim."));
    }
  };
  const onMarkClaim = () => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    void markClaimAt(from, to);
  };
  // Mark an AI-suggested sentence: find it in the doc first.
  const onMarkClaimText = (text: string) => {
    const range = editor && findTextRange(editor.state.doc, text);
    if (range) void markClaimAt(range.from, range.to);
    else toast.error("That sentence changed since it was suggested.");
  };
  // Select an AI-check passage so the user sees it in place.
  const onSelectText = (text: string) => {
    const range = editor ? findTextRange(editor.state.doc, text) : null;
    if (editor && range) editor.chain().focus().setTextSelection(range).scrollIntoView().run();
    else toast.error("That passage changed since the check.");
  };
  // What "Detect claims" scans: the selection, else the start of the
  // doc, capped at the plan's input limit.
  const claimScanText = () => {
    if (!editor) return "";
    const { from, to } = editor.state.selection;
    const text =
      from === to ? editor.getText() : editor.state.doc.textBetween(from, to, " ");
    return text.slice(0, maxInputChars);
  };
  // What "Suggest" cites: the selection, else the sentence the cursor
  // is in (or has just finished); `end` is its doc position.
  // ponytail: splits on .!? so "et al." / "3.5" cut a sentence short;
  // worst case a shorter query and an early citation spot.
  const citeSpan = () => {
    if (!editor) return null;
    const { from, to, $from } = editor.state.selection;
    const { doc } = editor.state;
    if (from !== to) return { text: doc.textBetween(from, to, " "), end: to };
    const start = $from.start();
    // One char per position ("￼" for inline atoms) so offsets map to the doc.
    const text = doc.textBetween(start, $from.end(), " ", "￼");
    let at = 0;
    for (const s of text.match(/[^.!?]*(?:[.!?]+\s*|$)/g) ?? []) {
      at += s.length;
      if (at >= $from.parentOffset) return { text: s, end: start + at };
    }
    return { text, end: start + text.length };
  };
  const citeText = () => (citeSpan()?.text ?? "").slice(0, 2000);
  const onRemoveClaim = async (claimId: Id<"claims">) => {
    editor?.chain().unsetClaim(claimId).run();
    await removeClaim({ claimId }).catch(() => {});
  };

  const grammarCount = grammarIssues?.length ?? 0;
  const wordCount = editor
    ? editor.getText().trim().split(/\s+/).filter(Boolean).length
    : 0;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/dashboard/documents"
          className="text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          ← All documents
        </Link>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <CollabPresence docId={docId} />
          <SaveIndicator
            status={worstStatus(
              saveStatus,
              syncError ? "error" : unsynced ? "saving" : sync.extension ? "saved" : "idle",
            )}
          />
          <span className="inline-flex items-center gap-1.5">
            {grammarLoading ? (
              <>
                <Loader2 className="size-3 animate-spin text-primary" />
                Suggesting…
              </>
            ) : (
              <>
                <BookOpen className="size-3 text-primary" />
                Live suggestions on
              </>
            )}
          </span>
          {truncated && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive"
              title={`Your plan allows ${maxInputChars} chars per check. Only the most recent ${maxInputChars} chars are being checked.`}
            >
              <AlertTriangle className="size-3" />
              Checking last {maxInputChars} chars
            </span>
          )}
          {!canEdit && doc !== null && doc !== undefined && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
              title="You have viewer access. Ask a workspace admin to grant editor rights."
            >
              <Eye className="size-3" />
              Read-only
            </span>
          )}
          {workspaceSystemPrompt && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-primary"
              title={`Workspace admin's instructions are applied to every AI action here:\n\n${workspaceSystemPrompt.length > 200 ? `${workspaceSystemPrompt.slice(0, 200)}…` : workspaceSystemPrompt}`}
            >
              <Sparkles className="size-3" />
              Workspace AI on
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRibbonVisible(!ribbonVisible)}
            aria-pressed={ribbonVisible}
            title={
              ribbonVisible
                ? "Switch to the compact toolbar"
                : "Show the full ribbon (insert, layout, references, export)"
            }
          >
            <PanelTop className="size-4" />
            Ribbon
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={toggleFocusMode}
            aria-label={focusMode ? "Exit focus mode" : "Enter focus mode"}
            title={focusMode ? "Exit focus mode" : "Enter focus mode"}
          >
            {focusMode ? (
              <Minimize2 className="size-4" />
            ) : (
              <Maximize2 className="size-4" />
            )}
            {focusMode ? "Exit focus" : "Focus"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPanelOpen(!panelOpen)}
            aria-label={panelOpen ? "Hide suggestions" : "Show suggestions"}
          >
            {panelOpen ? (
              <PanelRightClose className="size-4" />
            ) : (
              <PanelRightOpen className="size-4" />
            )}
            {panelOpen ? "Hide" : "Show"}
            {!panelOpen && grammarCount > 0 && (
              <span className="ms-1 rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground">
                {grammarCount}
              </span>
            )}
          </Button>
          {canEdit && (
            <Button variant="outline" size="sm" onClick={onDelete}>
              Delete
            </Button>
          )}
        </div>
      </div>

      <Input
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          debouncedSaveTitle(e.target.value);
        }}
        placeholder="Untitled"
        readOnly={!canEdit}
        className="h-14 rounded-none border-0 bg-transparent px-8 text-3xl font-semibold tracking-tight shadow-none focus-visible:ring-0 read-only:cursor-default"
      />

      <div
        className={
          panelOpen
            ? "grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]"
            : "grid gap-6"
        }
      >
        <div className="grid min-w-0 gap-3">
          {ribbonVisible && (
            <EditorRibbon
              editor={editor}
              canEdit={canEdit}
              hasSelection={hasSelection}
              onRunAi={(intent, hint) => void runAiOnSelection(intent, hint)}
              onOpenPanel={(target) => {
                setPanelOpen(true);
                setPanelTab(target);
              }}
              onToggleFocus={toggleFocusMode}
              onTogglePanel={() => setPanelOpen(!panelOpen)}
              onFindReplace={() => setFindOpen(true)}
              onInsertImage={(file) => void onInsertImage(file)}
              onImportDocx={() => importFileInputRef.current?.click()}
              onExport={onExport}
              onPrint={onPrint}
              onDelete={() => void onDelete()}
              panelOpen={panelOpen}
              focusMode={focusMode}
              wordCount={wordCount}
              documentId={docId}
              workspaceId={doc?.workspaceId ?? null}
              citationStyle={citationStyle}
              onSetCitationStyle={(style) =>
                setCitationStyle(String(docId), style)
              }
            />
          )}
          <div
            ref={editorCardRef}
            className="relative overflow-hidden rounded-2xl border border-border bg-card"
          >
            <EditorContent editor={editor} />
            <MarginNotes
              container={editorCardRef}
              claims={marginClaims}
              doc={currentDoc}
              onOpen={() => {
                setPanelOpen(true);
                setPanelTab("claims");
              }}
            />
          </div>
          {!ribbonVisible && (
            <CompactToolbar
              editor={editor}
              canEdit={canEdit}
              wordCount={wordCount}
            />
          )}
        </div>

        {panelOpen && (
          <div className="lg:sticky lg:top-6 lg:h-[calc(100svh-6rem)]">
            <EditorRightPanel
              activeTab={panelTab}
              onTabChange={setPanelTab}
              onClose={() => setPanelOpen(false)}
              grammarLoading={grammarLoading}
              grammarIssues={grammarIssues}
              grammarError={grammarError}
              onApplyIssue={applyIssue}
              onDismissIssue={dismissIssue}
              hasSelection={hasSelection}
              aiLoading={aiLoading}
              allowedIntents={usage?.allowedIntents ?? null}
              planName={usage?.planName ?? null}
              onRunAi={(intent, hint) => void runAiOnSelection(intent, hint)}
              activeSuggestion={suggestion}
              onAcceptSuggestion={acceptSuggestion}
              onRejectSuggestion={() => {
                sendFeedback({ outcome: "rejected" });
                setSuggestionSeed(null);
              }}
              onRateSuggestion={(rating) => sendFeedback({ rating })}
              versions={versions}
              onSaveVersion={(label) => void onSaveVersion(label)}
              onRestoreVersion={(id) => requestRestore(id)}
              onPreviewVersion={(id) => void onPreviewVersion(id)}
              previewingVersionId={previewingVersionId}
              previewContent={previewContent}
              previewMode={previewMode}
              onSetPreviewMode={setPreviewMode}
              diffChunks={diffChunks}
              savingVersion={savingVersion}
              restoringVersionId={restoringVersionId}
              documentText={documentText}
              grammarIssueCount={grammarIssues?.length ?? 0}
              outlineEntries={outlineEntries}
              onJumpToHeading={onJumpToHeading}
              wordCountGoal={wordCountGoal}
              onSetWordCountGoal={(goal) =>
                setWordCountGoal(String(docId), goal)
              }
              documentId={docId}
              liveCommentThreadIds={liveCommentThreadIds}
              liveClaimIds={liveClaimIds}
              onMarkClaim={onMarkClaim}
              onMarkClaimText={onMarkClaimText}
              claimScanText={claimScanText}
              onSelectText={onSelectText}
              onRemoveClaim={onRemoveClaim}
              workspaceId={doc?.workspaceId ?? null}
              citationStyle={citationStyle}
              onInsertCitation={(inText, forSentence) => {
                if (!editor) return;
                // After the selection (or the cited sentence), never over
                // it, and inside its closing .!? — "memory (Walker, 2020)."
                const { from, to } = editor.state.selection;
                const span = from !== to || forSentence ? citeSpan() : null;
                const at = span
                  ? span.end - (span.text.match(/[.!?]*\s*$/)?.[0].length ?? 0)
                  : to;
                const prev = editor.state.doc.textBetween(Math.max(0, at - 1), at);
                editor
                  .chain()
                  .focus()
                  .setTextSelection(at)
                  .insertContent(/\S/.test(prev) ? ` ${inText}` : inText)
                  .run();
              }}
              citeText={citeText}
            />
          </div>
        )}
      </div>

      {findOpen && (
        <FindReplaceDialog editor={editor} onClose={() => setFindOpen(false)} />
      )}

      <InlineEditorPopover editor={editor} />

      <MentionPicker
        editor={editor}
        workspaceId={doc?.workspaceId ?? null}
      />

      <input
        ref={importFileInputRef}
        type="file"
        accept="application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void onImportDocxFile(file);
        }}
      />

      <RestoreConfirmDialog
        open={pendingRestoreId !== null}
        onCancel={() => setPendingRestoreId(null)}
        onConfirm={() => void confirmRestore()}
      />
    </div>
  );
}

/**
 * Confirmation before restoring. Wraps base-ui's Dialog so users see a
 * proper themed prompt instead of the browser's blocking window.confirm.
 * Auto-checkpoint of current state before restore is explained here so
 * users know the operation is undoable.
 */
function RestoreConfirmDialog({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-foreground/40 backdrop-blur-sm" />
        <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[92vw] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-6 shadow-2xl">
          <Dialog.Title className="text-lg font-semibold text-foreground">
            Restore this version?
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-muted-foreground">
            Your current draft will be captured as a checkpoint first, so
            you can roll back the restore from the History tab if needed.
          </Dialog.Description>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button size="sm" onClick={onConfirm}>
              Restore
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Extract plain text from a Tiptap ProseMirror JSON document. Used
 * both for the diff view (comparing a version to the current draft)
 * and as a fallback when HTML rendering fails.
 */
/** Escape user text for safe embedding in an HTML template. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function extractPlainText(contentJson: string): string {
  try {
    const parsed = JSON.parse(contentJson) as unknown;
    return walkNode(parsed).trim();
  } catch {
    return "";
  }
}

function walkNode(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const n = node as {
    type?: string;
    text?: string;
    content?: unknown[];
  };
  if (n.type === "text" && typeof n.text === "string") return n.text;
  if (!Array.isArray(n.content)) return "";
  const parts = n.content.map((c) => walkNode(c));
  const isBlock =
    n.type === "doc" ||
    n.type === "paragraph" ||
    n.type === "heading" ||
    n.type === "blockquote" ||
    n.type === "bulletList" ||
    n.type === "orderedList" ||
    n.type === "listItem" ||
    n.type === "codeBlock";
  return parts.join(isBlock ? "\n\n" : "");
}

/**
 * Best-effort mapping from a raw text offset (returned by
 * doc.textBetween) to a ProseMirror position. Walks the doc's text
 * nodes and accumulates length.
 */
function findPositionForTextOffset(
  doc: import("@tiptap/pm/model").Node,
  targetOffset: number,
): number {
  let pos = 0;
  let running = 0;
  let found = -1;
  doc.descendants((node, nodePos) => {
    if (found >= 0) return false;
    if (node.isText) {
      const text = node.text ?? "";
      if (running + text.length >= targetOffset) {
        found = nodePos + (targetOffset - running);
        return false;
      }
      running += text.length;
    } else if (node.isBlock && running > 0 && nodePos > pos) {
      // Approximate block separator that textBetween joined with "\n\n"
      running += 2;
    }
    pos = nodePos;
    return true;
  });
  return found >= 0 ? found : 0;
}

/** Who else has this document open (convex/presence.ts), excluding you. */
function CollabPresence({ docId }: { docId: Id<"documents"> }) {
  const { isAuthenticated } = useConvexAuth();
  // Heartbeats need auth, which lands after the first render.
  return isAuthenticated ? <PresenceAvatars docId={docId} /> : null;
}

function PresenceAvatars({ docId }: { docId: Id<"documents"> }) {
  // The server takes the user from auth, so the userId passed is unused.
  const others = usePresence(api.presence, docId, "me") ?? [];
  if (others.length === 0) return null;
  return (
    <span className="flex -space-x-1.5">
      {others.slice(0, 5).map((p) => (
        <Avatar key={p.userId} title={p.name} className="size-6 ring-2 ring-background">
          <AvatarFallback className="text-[10px]">
            {p.name?.charAt(0).toUpperCase()}
          </AvatarFallback>
        </Avatar>
      ))}
      {others.length > 5 && <span className="pl-2.5">+{others.length - 5}</span>}
    </span>
  );
}

/** Title saves and content sync share one indicator: show the worse. */
const STATUS_ORDER: SaveStatus[] = ["idle", "saved", "saving", "retrying", "error"];
function worstStatus(a: SaveStatus, b: SaveStatus): SaveStatus {
  return STATUS_ORDER.indexOf(a) > STATUS_ORDER.indexOf(b) ? a : b;
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  const map = {
    idle: { label: "Ready", tone: "text-muted-foreground" },
    saving: { label: "Saving…", tone: "text-muted-foreground" },
    retrying: { label: "Retrying…", tone: "text-muted-foreground" },
    saved: { label: "Saved", tone: "text-primary" },
    error: { label: "Save failed", tone: "text-destructive" },
  }[status];
  const spinning = status === "saving" || status === "retrying";
  return (
    <span className={`font-medium ${map.tone}`}>
      {spinning ? (
        <span className="inline-flex items-center gap-1.5">
          <Loader2 className="size-3 animate-spin" /> {map.label}
        </span>
      ) : (
        map.label
      )}
    </span>
  );
}

/** Ids carried by a mark (comment threads, claims) still in the doc. */
function liveMarkIds(
  doc: import("@tiptap/pm/model").Node | null | undefined,
  markName: string,
  attr: string,
): Set<string> {
  const ids = new Set<string>();
  doc?.descendants((node) => {
    for (const mark of node.marks) {
      const id = mark.type.name === markName && String(mark.attrs[attr] ?? "");
      if (id) ids.add(id);
    }
  });
  return ids;
}

/**
 * Doc positions of the first occurrence of `text` inside a single
 * paragraph/heading. Maps textContent offsets to positions by walking
 * the block's inline children (atoms like mentions have a nodeSize
 * that differs from their text length).
 */
function findTextRange(
  doc: import("@tiptap/pm/model").Node,
  text: string,
): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (!node.isTextblock) return true;
    const start = node.textContent.indexOf(text);
    if (start < 0) return false;
    const at = (offset: number) => {
      let chars = 0;
      let p = pos + 1;
      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        const len = child.textContent.length;
        if (child.isText && offset <= chars + len) return p + (offset - chars);
        chars += len;
        p += child.nodeSize;
      }
      return p;
    };
    found = { from: at(start), to: at(start + text.length) };
    return false;
  });
  return found;
}
