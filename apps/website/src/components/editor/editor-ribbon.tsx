"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { Popover } from "@base-ui/react/popover";
import { api } from "@/lib/postgres/editor-api";
import type { Id } from "@/lib/postgres/ids";
import { useEditorState, type Editor } from "@tiptap/react";
import { useMutation, useQuery } from "@/lib/postgres/editor-api";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  BookmarkPlus,
  Braces,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ClipboardPaste,
  ClipboardType,
  Columns2,
  Columns3,
  Copy as CopyIcon,
  Eraser,
  Pencil,
  RotateCcw,
  FileText,
  Focus,
  GraduationCap,
  Highlighter,
  Image as ImageIcon,
  Indent,
  Italic,
  Leaf,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  MessageSquare,
  Minus,
  Outdent,
  Palette,
  PanelRight,
  Printer,
  Quote,
  Radical,
  Redo,
  Rows3,
  Rows4,
  Ruler,
  Scissors,
  Search,
  SpellCheck,
  SeparatorHorizontal,
  Sparkles,
  StickyNote,
  Strikethrough,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Table as TableIcon,
  Trash2,
  Type,
  Underline,
  Undo,
  UserRound,
  Wand2,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn, errorMessage } from "@/lib/utils";
import { useUIStore, type StyleOverride } from "@/stores/ui";

/**
 * Word-style ribbon. Tabs at the top swap the rendered ribbon body.
 * Each tab groups its controls into visually distinct sections with
 * a small caption at the bottom (Clipboard / Font / Paragraph /
 * Styles / Editing on the Home tab, etc.).
 *
 * Existing dropdown pickers (font family, font size, colour swatches,
 * line-height, block picker) live inside this file so the ribbon
 * ships as one self-contained module.
 */

type RibbonTabKey =
  | "home"
  | "insert"
  | "layout"
  | "references"
  | "review"
  | "view";

const TABS: { key: RibbonTabKey; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "insert", label: "Insert" },
  { key: "layout", label: "Layout" },
  { key: "references", label: "References" },
  { key: "review", label: "Review" },
  { key: "view", label: "View" },
];

/**
 * Ref to the outer ribbon container. Font pickers use it to
 * position their dropdowns beneath the whole ribbon rather than
 * beneath the input field they were opened from — otherwise the
 * popup floats over the paragraph/styles tools next to it.
 */
const RibbonAnchorContext = createContext<RefObject<HTMLDivElement | null> | null>(
  null,
);

type RibbonProps = {
  editor: Editor | null;
  canEdit: boolean;
  hasSelection: boolean;
  onRunAi: (
    intent:
      | "improve"
      | "fix"
      | "rewrite"
      | "shorten"
      | "expand"
      | "humanize"
      | "simplify"
      | "formalize"
      | "tone",
    hint?: string,
  ) => void;
  onOpenPanel: (tab: "ai" | "grammar" | "history") => void;
  onToggleFocus: () => void;
  onTogglePanel: () => void;
  onFindReplace: () => void;
  onInsertImage: (file: File) => void | Promise<void>;
  onExport: (
    format: "html" | "markdown" | "text" | "docx" | "pdf",
  ) => void;
  onImportDocx: () => void;
  onPrint: () => void;
  onDelete: () => void;
  panelOpen: boolean;
  focusMode: boolean;
  wordCount: number;
  /**
   * Identifiers for source-aware ribbon controls (citation library).
   * Documents without a workspace (legacy user-owned) show a limited
   * subset — the citation dropdown reads researchSources which is
   * workspace-scoped.
   */
  documentId: Id<"documents">;
  workspaceId: Id<"workspaces"> | null;
  /**
   * Citation style preference, forwarded to the server-side
   * formatter. Persisted per-document in the UI store; the picker
   * lives in the References ribbon.
   */
  citationStyle: "apa" | "mla" | "ieee" | "chicago";
  onSetCitationStyle: (style: "apa" | "mla" | "ieee" | "chicago") => void;
};

export function EditorRibbon(props: RibbonProps) {
  const { editor } = props;
  const [tab, setTab] = useState<RibbonTabKey>("home");
  const ribbonRef = useRef<HTMLDivElement>(null);

  // Re-render on selection so `isActive(...)` reflects the cursor.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!editor) return;
    const bump = () => setTick((t) => t + 1);
    editor.on("selectionUpdate", bump);
    return () => {
      editor.off("selectionUpdate", bump);
    };
  }, [editor]);

  if (!editor) {
    return (
      <div
        className="h-28 rounded-xl border border-border bg-card"
        aria-hidden
      />
    );
  }

  return (
    <RibbonAnchorContext.Provider value={ribbonRef}>
    <div
      ref={ribbonRef}
      // min-w-0: a grid item defaults to min-width:auto, so the
      // non-wrapping tool row would widen the ribbon past its column
      // and (being sticky z-10) paint over the right panel.
      className="sticky top-14 z-10 min-w-0 rounded-xl border border-border bg-card/95 backdrop-blur lg:top-0"
    >
      <RibbonTabBar
        active={tab}
        onChange={setTab}
        onQuickUndo={() => editor.chain().focus().undo().run()}
        onQuickRedo={() => editor.chain().focus().redo().run()}
        canUndo={editor.can().undo()}
        canRedo={editor.can().redo()}
        onExport={props.onExport}
        onImportDocx={props.onImportDocx}
        onPrint={props.onPrint}
        onDelete={props.onDelete}
        canEdit={props.canEdit}
      />
      <div className="border-t border-border px-2 py-2">
        {tab === "home" && <HomeRibbon {...props} editor={editor} />}
        {tab === "insert" && <InsertRibbon {...props} editor={editor} />}
        {tab === "layout" && <LayoutRibbon {...props} editor={editor} />}
        {tab === "references" && (
          <ReferencesRibbon {...props} editor={editor} />
        )}
        {tab === "review" && <ReviewRibbon {...props} editor={editor} />}
        {tab === "view" && <ViewRibbon {...props} editor={editor} />}
      </div>
    </div>
    </RibbonAnchorContext.Provider>
  );
}

// ─── Tab bar ──────────────────────────────────────────────────────

function RibbonTabBar({
  active,
  onChange,
  onQuickUndo,
  onQuickRedo,
  canUndo,
  canRedo,
  onExport,
  onImportDocx,
  onPrint,
  onDelete,
  canEdit,
}: {
  active: RibbonTabKey;
  onChange: (t: RibbonTabKey) => void;
  onQuickUndo: () => void;
  onQuickRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onExport: (
    format: "html" | "markdown" | "text" | "docx" | "pdf",
  ) => void;
  onImportDocx: () => void;
  onPrint: () => void;
  onDelete: () => void;
  canEdit: boolean;
}) {
  const ui = useUiText();

  return (
    <div className="flex items-center gap-1 px-2 py-1">
      <FileMenuButton
        onExport={onExport}
        onImportDocx={onImportDocx}
        onPrint={onPrint}
        onDelete={onDelete}
        canEdit={canEdit}
      />
      <div className="mx-1 h-4 w-px bg-border" />
      <button
        type="button"
        onClick={onQuickUndo}
        disabled={!canUndo}
        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40"
        aria-label={ui("Undo")}
        title={ui("Undo (Ctrl+Z)")}
      >
        <Undo className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={onQuickRedo}
        disabled={!canRedo}
        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40"
        aria-label={ui("Redo")}
        title={ui("Redo (Ctrl+Shift+Z)")}
      >
        <Redo className="size-3.5" />
      </button>
      <div className="mx-1 h-4 w-px bg-border" />
      <nav className="scrollbar-hide flex items-center gap-1 overflow-x-auto">
        {TABS.map((t) => {
          const isActive = active === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => onChange(t.key)}
              className={cn(
                "relative rounded-md px-3 py-1.5 text-xs font-semibold transition",
                isActive
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {ui(t.label)}
              {isActive && (
                <span className="absolute inset-x-2 -bottom-1 h-0.5 rounded-full bg-primary" />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

function FileMenuButton({
  onExport,
  onImportDocx,
  onPrint,
  onDelete,
  canEdit,
}: {
  onExport: (
    format: "html" | "markdown" | "text" | "docx" | "pdf",
  ) => void;
  onImportDocx: () => void;
  onPrint: () => void;
  onDelete: () => void;
  canEdit: boolean;
}) {
  const ui = useUiText();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-3 py-1 text-xs font-semibold text-primary transition hover:bg-primary/15"
        title={ui("File")}
      >
        <FileText className="size-3.5" />
        {ui("File")}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} className="min-w-56">
        {canEdit && (
          <>
            <DropdownMenuItem onSelect={onImportDocx}>
              <FileText />
              <span>{ui("Import DOCX…")}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => onExport("markdown")}>
          <FileText />
          <span>{ui("Export as Markdown")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onExport("html")}>
          <FileText />
          <span>{ui("Export as HTML")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onExport("text")}>
          <FileText />
          <span>{ui("Export as plain text")}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onExport("docx")}>
          <FileText />
          <span>{ui("Export as DOCX")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onExport("pdf")}>
          <FileText />
          <span>{ui("Export as PDF")}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onPrint}>
          <Printer />
          <span>{ui("Print")}</span>
          <DropdownMenuShortcut>{ui("Ctrl+P")}</DropdownMenuShortcut>
        </DropdownMenuItem>
        {canEdit && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 />
              <span>{ui("Delete document")}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ─── Ribbon primitives ────────────────────────────────────────────

function RibbonGroup({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
 const ui=useUiText();

  return (
    <div
      className={cn(
        // shrink-0: groups keep their natural width and the row
        // scrolls; letting them shrink crushed Styles to 0px.
        "flex shrink-0 flex-col rounded-md",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-1">{children}</div>
      {/* In flow (not absolute) so a group is never narrower than its
          label; an absolute label spilled onto the next group. */}
      <span className="mt-auto whitespace-nowrap pt-1 text-center text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground/80">
        {ui(label)}
      </span>
    </div>
  );
}

function RibbonSep() {
  return <div className="mx-1 h-16 w-px shrink-0 bg-border" />;
}

/** Small icon button (24×24). */
export function RBtn({
  onClick,
  active,
  disabled,
  label,
  children,
}: {
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  label: string;
  children: React.ReactNode;
}) {
 const ui=useUiText();

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ui(label)}
      title={ui(label)}
      className={cn(
        "inline-flex size-8 items-center justify-center rounded-md text-sm transition disabled:opacity-40",
        active
          ? "bg-primary/15 text-primary"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** Large tile button — icon on top, label under. */
function RTile({
  onClick,
  active,
  disabled,
  label,
  icon: Icon,
}: {
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}) {
 const ui=useUiText();

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ui(label)}
      title={ui(label)}
      className={cn(
        "inline-flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[10px] font-medium transition disabled:opacity-40",
        active
          ? // Slightly stronger tint + border so the active state is
            // visible at a glance in light mode; /15 alpha wasn't
            // distinguishable enough from the default hover state.
            "bg-primary/20 text-primary ring-1 ring-primary/25"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Icon className="size-5" />
      <span className="max-w-16 truncate text-center leading-tight">
        {ui(label)}
      </span>
    </button>
  );
}

/**
 * Tone picker for the Review ribbon. Fires the `tone` rewrite intent
 * with the preset name as the hint so the prompt template can inline
 * it. The 8 presets cover the range most SomVerba users write in —
 * confirmed against Grammarly/Wordtune tone taxonomies.
 */
const TONE_PRESETS = [
  "Professional",
  "Friendly",
  "Confident",
  "Persuasive",
  "Concise",
  "Empathetic",
  "Formal",
  "Casual",
] as const;

function ToneMenu({
  disabled,
  onPick,
}: {
  disabled?: boolean;
  onPick: (tone: string) => void;
}) {
  const ui = useUiText();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={ui("Change tone")}
          title={ui("Change tone")}
          className={cn(
            "inline-flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[10px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40",
          )}
        >
          <Palette className="size-5" />
          <span className="max-w-16 truncate text-center leading-tight">
            {ui("Tone")}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40">
        {TONE_PRESETS.map((preset) => (
          <DropdownMenuItem
            key={preset}
            onClick={() => onPick(preset.toLowerCase())}
          >
            {ui(preset)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ─── HOME ─────────────────────────────────────────────────────────

function HomeRibbon({
  editor,
  onFindReplace,
}: RibbonProps & { editor: Editor }) {
  const ui = useUiText();

  const currentFontFamily =
    (editor.getAttributes("textStyle").fontFamily as string | undefined) ??
    "";
  const currentFontSize =
    (editor.getAttributes("textStyle").fontSize as string | undefined) ?? "";
  const currentColor =
    (editor.getAttributes("textStyle").color as string | undefined) ?? "";
  const currentHighlight =
    (editor.getAttributes("highlight").color as string | undefined) ?? "";
  const currentLineHeight =
    (editor.getAttributes("paragraph").lineHeight as string | undefined) ??
    (editor.getAttributes("heading").lineHeight as string | undefined) ??
    "";

  const copy = async () => {
    if (typeof window === "undefined" || !window.navigator?.clipboard) return;
    const { from, to } = editor.state.selection;
    if (from === to) return;
    const text = editor.state.doc.textBetween(from, to, "\n");
    try {
      await window.navigator.clipboard.writeText(text);
      toast.success("Copied.");
    } catch {
      toast.error("Copy blocked by the browser.");
    }
  };
  const cut = async () => {
    await copy();
    editor.chain().focus().deleteSelection().run();
  };
  const paste = async () => {
    if (typeof window === "undefined" || !window.navigator?.clipboard) return;
    try {
      const text = await window.navigator.clipboard.readText();
      editor.chain().focus().insertContent(text).run();
    } catch {
      toast.error("Paste blocked — use Ctrl+V.");
    }
  };

  return (
    <div className="flex items-stretch gap-2 overflow-x-auto [scrollbar-width:thin]">
      {/* ── Clipboard ─────────────────────────────────────────── */}
      <RibbonGroup label={ui("Clipboard")}>
        <div className="flex items-center gap-1">
          <RTile onClick={paste} label={ui("Paste")} icon={ClipboardPaste} />
          <div className="flex flex-col gap-1">
            <RBtn onClick={cut} label={ui("Cut")}>
              <Scissors className="size-4" />
            </RBtn>
            <RBtn onClick={copy} label={ui("Copy")}>
              <CopyIcon className="size-4" />
            </RBtn>
          </div>
        </div>
      </RibbonGroup>

      <RibbonSep />

      {/* ── Font ──────────────────────────────────────────────── */}
      <RibbonGroup label={ui("Font")}>
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1">
            <FontFamilyPicker editor={editor} current={currentFontFamily} />
            <FontSizePicker editor={editor} current={currentFontSize} />
            <RBtn
              onClick={() => bumpFontSize(editor, currentFontSize, +2)}
              label={ui("Grow font")}
            >
              <span className="text-[13px] font-semibold">A</span>
              <span className="text-[10px]">▲</span>
            </RBtn>
            <RBtn
              onClick={() => bumpFontSize(editor, currentFontSize, -2)}
              label={ui("Shrink font")}
            >
              <span className="text-[10px] font-semibold">A</span>
              <span className="text-[10px]">▼</span>
            </RBtn>
            <RBtn
              onClick={() =>
                editor.chain().focus().clearNodes().unsetAllMarks().run()
              }
              label={ui("Clear formatting")}
            >
              <Eraser className="size-4" />
            </RBtn>
          </div>
          <div className="flex items-center gap-1">
            <RBtn
              onClick={() => editor.chain().focus().toggleBold().run()}
              active={editor.isActive("bold")}
              label={ui("Bold")}
            >
              <Bold className="size-4" />
            </RBtn>
            <RBtn
              onClick={() => editor.chain().focus().toggleItalic().run()}
              active={editor.isActive("italic")}
              label={ui("Italic")}
            >
              <Italic className="size-4" />
            </RBtn>
            <RBtn
              onClick={() => editor.chain().focus().toggleUnderline().run()}
              active={editor.isActive("underline")}
              label={ui("Underline")}
            >
              <Underline className="size-4" />
            </RBtn>
            <RBtn
              onClick={() => editor.chain().focus().toggleStrike().run()}
              active={editor.isActive("strike")}
              label={ui("Strikethrough")}
            >
              <Strikethrough className="size-4" />
            </RBtn>
            <div className="mx-0.5 h-5 w-px bg-border" />
            <RBtn
              onClick={() => editor.chain().focus().toggleSubscript().run()}
              active={editor.isActive("subscript")}
              label={ui("Subscript")}
            >
              <SubscriptIcon className="size-4" />
            </RBtn>
            <RBtn
              onClick={() => editor.chain().focus().toggleSuperscript().run()}
              active={editor.isActive("superscript")}
              label={ui("Superscript")}
            >
              <SuperscriptIcon className="size-4" />
            </RBtn>
            <div className="mx-0.5 h-5 w-px bg-border" />
            <ColorPicker
              editor={editor}
              current={currentHighlight}
              kind="highlight"
              label={ui("Highlight")}
            />
            <ColorPicker
              editor={editor}
              current={currentColor}
              kind="color"
              label={ui("Text color")}
            />
          </div>
        </div>
      </RibbonGroup>

      <RibbonSep />

      {/* ── Paragraph ─────────────────────────────────────────── */}
      <RibbonGroup label={ui("Paragraph")}>
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1">
            <RBtn
              onClick={() => editor.chain().focus().toggleBulletList().run()}
              active={editor.isActive("bulletList")}
              label={ui("Bullets")}
            >
              <List className="size-4" />
            </RBtn>
            <RBtn
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              active={editor.isActive("orderedList")}
              label={ui("Numbering")}
            >
              <ListOrdered className="size-4" />
            </RBtn>
            <RBtn
              onClick={() => editor.chain().focus().toggleTaskList().run()}
              active={editor.isActive("taskList")}
              label={ui("Checklist")}
            >
              <ListChecks className="size-4" />
            </RBtn>
            <div className="mx-0.5 h-5 w-px bg-border" />
            <RBtn
              onClick={() => editor.chain().focus().liftListItem("listItem").run()}
              label={ui("Decrease indent")}
            >
              <Outdent className="size-4" />
            </RBtn>
            <RBtn
              onClick={() => editor.chain().focus().sinkListItem("listItem").run()}
              label={ui("Increase indent")}
            >
              <Indent className="size-4" />
            </RBtn>
          </div>
          <div className="flex items-center gap-1">
            <RBtn
              onClick={() =>
                editor.chain().focus().setTextAlign("left").run()
              }
              active={editor.isActive({ textAlign: "left" })}
              label={ui("Align left")}
            >
              <AlignLeft className="size-4" />
            </RBtn>
            <RBtn
              onClick={() =>
                editor.chain().focus().setTextAlign("center").run()
              }
              active={editor.isActive({ textAlign: "center" })}
              label={ui("Align center")}
            >
              <AlignCenter className="size-4" />
            </RBtn>
            <RBtn
              onClick={() =>
                editor.chain().focus().setTextAlign("right").run()
              }
              active={editor.isActive({ textAlign: "right" })}
              label={ui("Align right")}
            >
              <AlignRight className="size-4" />
            </RBtn>
            <RBtn
              onClick={() =>
                editor.chain().focus().setTextAlign("justify").run()
              }
              active={editor.isActive({ textAlign: "justify" })}
              label={ui("Justify")}
            >
              <AlignJustify className="size-4" />
            </RBtn>
            <div className="mx-0.5 h-5 w-px bg-border" />
            <LineHeightPicker editor={editor} current={currentLineHeight} />
          </div>
        </div>
      </RibbonGroup>

      <RibbonSep />

      {/* ── Styles ────────────────────────────────────────────── */}
      <StyleGallery editor={editor} />

      <RibbonSep />

      {/* ── Editing ───────────────────────────────────────────── */}
      <RibbonGroup label={ui("Editing")}>
        <div className="flex flex-col gap-1">
          <RBtn onClick={onFindReplace} label={ui("Find & replace")}>
            <Search className="size-4" />
          </RBtn>
          <RBtn
            onClick={() => editor.chain().focus().selectAll().run()}
            label={ui("Select all")}
          >
            <span className="text-[10px] font-bold">{ui("A+")}</span>
          </RBtn>
        </div>
      </RibbonGroup>
    </div>
  );
}

// ─── INSERT ───────────────────────────────────────────────────────

function InsertRibbon({
  editor,
  onInsertImage,
}: RibbonProps & { editor: Editor }) {
  const ui = useUiText();

  const imageInputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-stretch gap-2 overflow-x-auto [scrollbar-width:thin]">
      <RibbonGroup label={ui("Tables")}>
        <RTile
          onClick={() =>
            editor
              .chain()
              .focus()
              .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
              .run()
          }
          label={ui("Table")}
          icon={TableIcon}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Illustrations")}>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void onInsertImage(file);
          }}
        />
        <RTile
          onClick={() => imageInputRef.current?.click()}
          label={ui("Image")}
          icon={ImageIcon}
        />
        <ImageSizeMenu editor={editor} />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Links")}>
        <RTile
          onClick={() => insertLinkPrompt(editor)}
          label={ui("Link")}
          icon={Link2}
        />
        <RTile
          onClick={() => {
            const name = window.prompt("Bookmark name (used by cross-references):");
            if (name && name.trim()) {
              editor.chain().focus().insertBookmark({ name: name.trim() }).run();
            }
          }}
          label={ui("Bookmark")}
          icon={BookmarkPlus}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Text")}>
        <RTile
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          label={ui("Quote")}
          icon={Quote}
        />
        <RTile
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          label={ui("Code")}
          icon={Braces}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Symbols")}>
        <RTile
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
          label={ui("Rule")}
          icon={Minus}
        />
        <RTile
          onClick={() => {
            const expr = window.prompt("LaTeX expression (inline):");
            if (expr && expr.trim()) {
              editor.chain().focus().insertMathInline({ expr: expr.trim() }).run();
            }
          }}
          label={ui("Inline math")}
          icon={Radical}
        />
        <RTile
          onClick={() => {
            const expr = window.prompt("LaTeX expression (block):");
            if (expr && expr.trim()) {
              editor.chain().focus().insertMathBlock({ expr: expr.trim() }).run();
            }
          }}
          label={ui("Block math")}
          icon={Radical}
        />
      </RibbonGroup>
    </div>
  );
}

// ─── LAYOUT ───────────────────────────────────────────────────────

function LayoutRibbon({ editor }: RibbonProps & { editor: Editor }) {
  const ui = useUiText();

  // Subscribe to the doc's attrs so tile labels update the moment
  // the user changes paper size / header / watermark from the same
  // ribbon. Return `doc.attrs` bare (no `?? {}` fallback) so the
  // referential-equality check stays valid — a fresh `{}` fallback
  // would defeat the memo and force a re-render on every state
  // tick during the transient editor-null window.
  const docAttrs = useEditorState({
    editor,
    selector: (ctx) => ctx.editor?.state.doc.attrs,
    equalityFn: (a, b) => a === b,
  });
  const paperSize = String(docAttrs?.paperSize ?? "Letter");
  const orientation = String(docAttrs?.orientation ?? "portrait");
  const margin = String(docAttrs?.margin ?? "normal");
  const headerText = String(docAttrs?.headerText ?? "");
  const footerText = String(docAttrs?.footerText ?? "");
  const watermark = String(docAttrs?.watermark ?? "");
  return (
    <div className="flex items-stretch gap-2 overflow-x-auto [scrollbar-width:thin]">
      <RibbonGroup label={ui("Page setup")}>
        <PageSizeMenu editor={editor} current={paperSize} />
        <PageOrientationMenu editor={editor} current={orientation} />
        <PageMarginMenu editor={editor} current={margin} />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Header & footer")}>
        {/* Active state (bg-primary/15 + text-primary) replaces the
            "✓" suffix from earlier so the tile width stays constant
            — the label would otherwise widen 10px when a header is
            set and shift the whole group. */}
        <RTile
          onClick={() => {
            const next = window.prompt(
              "Page header (shown in print + PDF):",
              headerText,
            );
            if (next !== null) editor.chain().setPageHeader(next).run();
          }}
          label={ui("Header")}
          icon={Rows3}
          active={headerText.length > 0}
        />
        <RTile
          onClick={() => {
            const next = window.prompt(
              "Page footer (shown in print + PDF):",
              footerText,
            );
            if (next !== null) editor.chain().setPageFooter(next).run();
          }}
          label={ui("Footer")}
          icon={Rows3}
          active={footerText.length > 0}
        />
        <RTile
          onClick={() => {
            const next = window.prompt(
              "Watermark (e.g. DRAFT, CONFIDENTIAL — leave blank to clear):",
              watermark,
            );
            if (next !== null) editor.chain().setWatermark(next).run();
          }}
          label={ui("Watermark")}
          icon={Rows3}
          active={watermark.length > 0}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Paragraph")}>
        <div className="flex flex-col gap-1">
          <RBtn
            onClick={() =>
              editor.chain().focus().liftListItem("listItem").run()
            }
            label={ui("Decrease indent")}
          >
            <Outdent className="size-4" />
          </RBtn>
          <RBtn
            onClick={() =>
              editor.chain().focus().sinkListItem("listItem").run()
            }
            label={ui("Increase indent")}
          >
            <Indent className="size-4" />
          </RBtn>
        </div>
        <LineHeightPicker
          editor={editor}
          current={
            (editor.getAttributes("paragraph").lineHeight as string) ?? ""
          }
        />
        <ParagraphSpacingMenu editor={editor} />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Arrange")}>
        <RTile
          onClick={() => editor.chain().focus().insertPageBreak().run()}
          label={ui("Page break")}
          icon={FileText}
        />
        <RTile
          onClick={() => editor.chain().focus().insertSectionBreak().run()}
          label={ui("Section break")}
          icon={SeparatorHorizontal}
        />
        <RTile
          onClick={() => editor.chain().focus().insertColumns(2).run()}
          label={ui("2 columns")}
          icon={Columns2}
        />
        <RTile
          onClick={() => editor.chain().focus().insertColumns(3).run()}
          label={ui("3 columns")}
          icon={Columns3}
        />
      </RibbonGroup>
    </div>
  );
}

// ─── REFERENCES ───────────────────────────────────────────────────

function ReferencesRibbon({
  editor,
  workspaceId,
  documentId,
  citationStyle,
  onSetCitationStyle,
}: RibbonProps & { editor: Editor }) {
  const ui = useUiText();

  return (
    <div className="flex items-stretch gap-2 overflow-x-auto [scrollbar-width:thin]">
      <RibbonGroup label={ui("Footnotes")}>
        <RTile
          onClick={() => {
            const note = window.prompt("Footnote text:");
            if (note && note.trim()) {
              editor.chain().focus().insertFootnote({ note: note.trim() }).run();
            }
          }}
          label={ui("Insert footnote")}
          icon={StickyNote}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Cross-references")}>
        <RTile
          onClick={() => {
            const name = window.prompt(
              "Bookmark name to reference (must already exist):",
            );
            if (name && name.trim()) {
              editor
                .chain()
                .focus()
                .insertCrossReference({ name: name.trim() })
                .run();
            }
          }}
          label={ui("Insert xref")}
          icon={Link2}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Citations")}>
        <RTile
          onClick={() => window.open("/dashboard/citations", "_self")}
          label={ui("Manage")}
          icon={ClipboardList}
        />
        <CitationStylePicker
          style={citationStyle}
          onChange={onSetCitationStyle}
        />
        <CitationInsertMenu
          editor={editor}
          workspaceId={workspaceId}
          style={citationStyle}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Bibliography")}>
        <BibliographyInsertTile
          editor={editor}
          documentId={documentId}
          style={citationStyle}
        />
        <CitationImportTile workspaceId={workspaceId} />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Sources")}>
        <RTile
          onClick={() => window.open("/dashboard/research", "_self")}
          label={ui("Research")}
          icon={Search}
        />
      </RibbonGroup>
    </div>
  );
}

// ─── REVIEW ───────────────────────────────────────────────────────

function ReviewRibbon({
  editor,
  onRunAi,
  onOpenPanel,
  hasSelection,
  documentId,
}: RibbonProps & { editor: Editor }) {
  const ui = useUiText();

  const canRunSelection = hasSelection;
  return (
    <div className="flex items-stretch gap-2 overflow-x-auto [scrollbar-width:thin]">
      <RibbonGroup label={ui("Proofing")}>
        <RTile
          onClick={() => onOpenPanel("grammar")}
          label={ui("Grammar")}
          icon={SpellCheck}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("AI writing")}>
        <RTile
          onClick={() => onRunAi("improve")}
          label={ui("Improve")}
          icon={Sparkles}
          disabled={!canRunSelection}
        />
        <RTile
          onClick={() => onRunAi("fix")}
          label={ui("Fix")}
          icon={SpellCheck}
          disabled={!canRunSelection}
        />
        <RTile
          onClick={() => onRunAi("rewrite")}
          label={ui("Rewrite")}
          icon={Wand2}
          disabled={!canRunSelection}
        />
        <RTile
          onClick={() => onRunAi("shorten")}
          label={ui("Shorten")}
          icon={ArrowUp}
          disabled={!canRunSelection}
        />
        <RTile
          onClick={() => onRunAi("expand")}
          label={ui("Expand")}
          icon={ArrowDown}
          disabled={!canRunSelection}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Rewrite as")}>
        <RTile
          onClick={() => onRunAi("humanize")}
          label={ui("Humanize")}
          icon={UserRound}
          disabled={!canRunSelection}
        />
        <RTile
          onClick={() => onRunAi("simplify")}
          label={ui("Simplify")}
          icon={Leaf}
          disabled={!canRunSelection}
        />
        <RTile
          onClick={() => onRunAi("formalize")}
          label={ui("Formalize")}
          icon={GraduationCap}
          disabled={!canRunSelection}
        />
        <ToneMenu
          disabled={!canRunSelection}
          onPick={(tone) => onRunAi("tone", tone)}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Comments")}>
        <AddCommentTile editor={editor} documentId={documentId} />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Editor")}>
        <RTile
          onClick={() => {
            const words = editor.getText().trim().split(/\s+/).filter(Boolean).length;
            toast.info(`${words.toLocaleString()} words in this document.`);
          }}
          label={ui("Word count")}
          icon={Type}
        />
      </RibbonGroup>
    </div>
  );
}

// ─── VIEW ─────────────────────────────────────────────────────────

function ViewRibbon({
  onToggleFocus,
  onTogglePanel,
  panelOpen,
  focusMode,
  wordCount,
}: RibbonProps & { editor: Editor }) {
  const ui = useUiText();

  return (
    <div className="flex items-stretch gap-2 overflow-x-auto [scrollbar-width:thin]">
      <RibbonGroup label={ui("Views")}>
        <RTile
          onClick={onToggleFocus}
          active={focusMode}
          label={focusMode ? ui("Exit focus") : ui("Focus")}
          icon={Focus}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Show")}>
        <RTile
          onClick={onTogglePanel}
          active={panelOpen}
          label={ui("Panel")}
          icon={PanelRight}
        />
        <RTile
          onClick={() =>
            toast.info("Ruler + gridlines arrive with the layout batch.")
          }
          label={ui("Ruler")}
          icon={Ruler}
        />
      </RibbonGroup>

      <RibbonSep />

      <RibbonGroup label={ui("Stats")}>
        <div className="flex h-14 items-center rounded-md bg-muted px-3 text-xs">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {ui("Words")}</p>
            <p className="text-sm font-semibold tabular-nums">
              {wordCount.toLocaleString()}
            </p>
          </div>
        </div>
      </RibbonGroup>
    </div>
  );
}

// ─── Style gallery ────────────────────────────────────────────────

type StylePreset = {
  key: string;
  label: string;
  match: (editor: Editor) => boolean;
  apply: (editor: Editor) => void;
  className: string;
};

/** Six curated styles — Word's Home tab intent. */
const STYLE_PRESETS: StylePreset[] = [
  {
    key: "normal",
    label: "Normal",
    match: (e) =>
      !e.isActive("heading") &&
      !e.isActive("blockquote") &&
      !e.isActive("codeBlock"),
    apply: (e) => e.chain().focus().setParagraph().run(),
    className: "text-sm",
  },
  {
    key: "title",
    label: "Title",
    match: (e) => e.isActive("heading", { level: 1 }),
    apply: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(),
    className: "text-lg font-bold text-primary",
  },
  {
    key: "subtitle",
    label: "Subtitle",
    match: (e) => e.isActive("heading", { level: 2 }),
    apply: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
    className: "text-base italic text-muted-foreground",
  },
  {
    key: "h1",
    label: "Heading 1",
    match: (e) => e.isActive("heading", { level: 3 }),
    apply: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(),
    className: "text-base font-bold",
  },
  {
    key: "h2",
    label: "Heading 2",
    match: (e) => e.isActive("heading", { level: 4 }),
    apply: (e) => e.chain().focus().toggleHeading({ level: 4 }).run(),
    className: "text-sm font-semibold",
  },
  {
    key: "h3",
    label: "Heading 3",
    match: (e) => e.isActive("heading", { level: 5 }),
    apply: (e) => e.chain().focus().toggleHeading({ level: 5 }).run(),
    className: "text-sm font-medium",
  },
];

function StyleGallery({ editor }: { editor: Editor }) {
  const ui = useUiText();

  // Persisted per-style overrides (font family / size / color) so
  // users can customise a style once and have it stick.
  const overrides = useUIStore((s) => s.styleOverrides);
  const setOverride = useUIStore((s) => s.setStyleOverride);
  const resetOverride = useUIStore((s) => s.resetStyleOverride);

  // Chevron scroller — replaces the browser scrollbar. Buttons are
  // hidden when the strip fits, and their disabled state reflects
  // hit-the-edge on either side.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const update = () => {
      const over = el.scrollWidth > el.clientWidth + 4;
      setOverflowing(over);
      setCanScrollLeft(el.scrollLeft > 4);
      setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);

  const scrollBy = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 160, behavior: "smooth" });
  };

  const applyPreset = (preset: StylePreset) => {
    // Apply the block-level command first, then layer any user
    // overrides on the resulting selection.
    preset.apply(editor);
    const override = overrides[preset.key];
    if (!override) return;
    const chain = editor.chain().focus();
    if (override.fontFamily === "") chain.unsetFontFamily();
    else if (override.fontFamily) chain.setFontFamily(override.fontFamily);
    if (override.fontSize === "") chain.unsetFontSize();
    else if (override.fontSize) chain.setFontSize(override.fontSize);
    if (override.color === "") chain.unsetColor();
    else if (override.color) chain.setColor(override.color);
    chain.run();
  };

  return (
    <RibbonGroup label={ui("Styles")} className="min-w-56 flex-1">
      <div className="relative flex w-full min-w-0 items-stretch">
        <button
          type="button"
          onClick={() => scrollBy(-1)}
          disabled={!canScrollLeft}
          aria-label={ui("Scroll styles left")}
          className={cn(
            "absolute left-0 z-10 flex h-full w-6 items-center justify-center rounded-l-md bg-gradient-to-r from-card via-card/90 to-transparent text-muted-foreground transition hover:text-foreground disabled:opacity-30",
            !overflowing && "hidden",
          )}
        >
          <ChevronLeft className="size-4" />
        </button>
        <div
          ref={scrollerRef}
          className="scrollbar-hide flex flex-1 items-stretch gap-1 overflow-x-auto scroll-smooth px-6"
        >
          {STYLE_PRESETS.map((preset) => (
            <StyleTile
              key={preset.key}
              preset={preset}
              editor={editor}
              override={overrides[preset.key]}
              onApply={() => applyPreset(preset)}
              onSaveOverride={(patch) => setOverride(preset.key, patch)}
              onResetOverride={() => resetOverride(preset.key)}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => scrollBy(1)}
          disabled={!canScrollRight}
          aria-label={ui("Scroll styles right")}
          className={cn(
            "absolute right-0 z-10 flex h-full w-6 items-center justify-center rounded-r-md bg-gradient-to-l from-card via-card/90 to-transparent text-muted-foreground transition hover:text-foreground disabled:opacity-30",
            !overflowing && "hidden",
          )}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
    </RibbonGroup>
  );
}

/**
 * Single style tile. Click to apply. Hover to reveal a small pencil
 * icon; clicking it opens a Modify Style popover with font family /
 * font size / color inputs saved to the Zustand store.
 */
function StyleTile({
  preset,
  editor,
  override,
  onApply,
  onSaveOverride,
  onResetOverride,
}: {
  preset: StylePreset;
  editor: Editor;
  override?: StyleOverride;
  onApply: () => void;
  onSaveOverride: (patch: StyleOverride) => void;
  onResetOverride: () => void;
}) {
  const ui = useUiText();

  const [editing, setEditing] = useState(false);
  const active = preset.match(editor);
  const previewStyle: React.CSSProperties = {
    fontFamily: override?.fontFamily || undefined,
    fontSize: override?.fontSize || undefined,
    color: override?.color || undefined,
  };
  return (
    <div className="group/tile relative shrink-0">
      <button
        type="button"
        onClick={onApply}
        title={ui(preset.label)}
        className={cn(
          "flex h-14 min-w-24 flex-col items-center justify-center rounded-md border px-3 transition",
          active
            ? "border-primary bg-primary/5 shadow-sm"
            : "border-border bg-background hover:border-primary/40 hover:bg-primary/5",
        )}
      >
        <span className={cn("mb-1", preset.className)} style={previewStyle}>
          {ui("Aa")}</span>
        <span className="text-[10px] font-medium text-muted-foreground">
          {preset.label}
        </span>
      </button>
      <Popover.Root open={editing} onOpenChange={setEditing}>
        <Popover.Trigger
          onClick={(e) => {
            e.stopPropagation();
            setEditing(true);
          }}
          aria-label={`${ui("Modify")} ${ui(preset.label)}`}
          title={`${ui("Modify")} ${ui(preset.label)}`}
          className={cn(
            "absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-background/90 text-muted-foreground opacity-0 shadow-sm transition group-hover/tile:opacity-100 hover:text-foreground focus-visible:opacity-100",
          )}
        >
          <Pencil className="size-3" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6}>
            <Popover.Popup className="z-50 w-64 rounded-xl border border-border bg-popover p-3 shadow-lg">
              <StyleOverrideForm
                label={preset.label}
                initial={override ?? {}}
                onSave={(patch) => {
                  onSaveOverride(patch);
                  setEditing(false);
                }}
                onReset={() => {
                  onResetOverride();
                  setEditing(false);
                }}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

function StyleOverrideForm({
  label,
  initial,
  onSave,
  onReset,
}: {
  label: string;
  initial: StyleOverride;
  onSave: (patch: StyleOverride) => void;
  onReset: () => void;
}) {
  const ui = useUiText();

  const [fontFamily, setFontFamily] = useState(initial.fontFamily ?? "");
  const [fontSize, setFontSize] = useState(
    (initial.fontSize ?? "").replace(/px$/, ""),
  );
  const [color, setColor] = useState(initial.color ?? "");
  return (
    <div className="grid gap-3 text-xs">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {ui("Modify ")}{ui(label)}
      </p>
      <label className="grid gap-1">
        <span className="font-medium text-foreground">{ui("Font")}</span>
        <input
          value={fontFamily}
          onChange={(e) => setFontFamily(e.target.value)}
          placeholder={ui("Any CSS font-family")}
          className="h-8 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        />
      </label>
      <label className="grid gap-1">
        <span className="font-medium text-foreground">{ui("Size (px)")}</span>
        <input
          value={fontSize}
          onChange={(e) => setFontSize(e.target.value)}
          placeholder={ui("e.g. 18")}
          inputMode="decimal"
          className="h-8 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        />
      </label>
      <label className="grid gap-1">
        <span className="font-medium text-foreground">{ui("Color")}</span>
        <input
          type="color"
          value={color || "#000000"}
          onChange={(e) => setColor(e.target.value)}
          className="h-8 w-full cursor-pointer rounded-md border border-input bg-background"
        />
      </label>
      <div className="mt-1 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <RotateCcw className="size-3" />
          {ui("Reset")}</button>
        <button
          type="button"
          onClick={() =>
            onSave({
              fontFamily: fontFamily.trim() || undefined,
              fontSize: fontSize.trim() ? `${fontSize.trim()}px` : undefined,
              color: color || undefined,
            })
          }
          className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground transition hover:opacity-90"
        >
          <Check className="size-3" />
          {ui("Save")}</button>
      </div>
    </div>
  );
}

// ─── Pickers (font family / size / color / line height) ─────────

const FONT_FAMILIES: { label: string; value: string; group?: string }[] = [
  { label: "Default", value: "", group: "General" },
  { label: "DM Sans", value: "DM Sans, system-ui, sans-serif", group: "Sans" },
  { label: "Inter", value: "Inter, system-ui, sans-serif", group: "Sans" },
  { label: "Geist", value: "Geist, system-ui, sans-serif", group: "Sans" },
  { label: "Roboto", value: "Roboto, Arial, sans-serif", group: "Sans" },
  { label: "Open Sans", value: '"Open Sans", Arial, sans-serif', group: "Sans" },
  { label: "Lato", value: "Lato, Arial, sans-serif", group: "Sans" },
  { label: "Source Sans 3", value: '"Source Sans 3", Arial, sans-serif', group: "Sans" },
  { label: "Manrope", value: "Manrope, Arial, sans-serif", group: "Sans" },
  { label: "Arial", value: "Arial, sans-serif", group: "Sans" },
  { label: "Helvetica", value: "Helvetica, Arial, sans-serif", group: "Sans" },
  { label: "Verdana", value: "Verdana, Geneva, sans-serif", group: "Sans" },
  { label: "Merriweather", value: "Merriweather, Georgia, serif", group: "Serif" },
  { label: "Georgia", value: "Georgia, serif", group: "Serif" },
  { label: "Times New Roman", value: "'Times New Roman', Times, serif", group: "Serif" },
  { label: "EB Garamond", value: '"EB Garamond", Georgia, serif', group: "Serif" },
  { label: "Libre Baskerville", value: '"Libre Baskerville", Georgia, serif', group: "Serif" },
  { label: "Lora", value: "Lora, Georgia, serif", group: "Serif" },
  { label: "JetBrains Mono", value: '"JetBrains Mono", ui-monospace, monospace', group: "Mono" },
  { label: "Fira Code", value: '"Fira Code", ui-monospace, monospace', group: "Mono" },
  { label: "Source Code Pro", value: '"Source Code Pro", ui-monospace, monospace', group: "Mono" },
  { label: "IBM Plex Mono", value: '"IBM Plex Mono", ui-monospace, monospace', group: "Mono" },
  { label: "Courier New", value: "'Courier New', Courier, monospace", group: "Mono" },
];

const FONT_SIZES = [
  "8px",
  "9px",
  "10px",
  "11px",
  "12px",
  "14px",
  "16px",
  "18px",
  "20px",
  "22px",
  "24px",
  "26px",
  "28px",
  "32px",
  "36px",
  "48px",
  "60px",
  "72px",
];

const LINE_HEIGHTS = ["1.0", "1.15", "1.5", "2.0", "2.5", "3.0"];

const TEXT_COLORS = [
  { label: "Default", value: "" },
  { label: "Black", value: "#0f172a" },
  { label: "Slate", value: "#475569" },
  { label: "Grey", value: "#94a3b8" },
  { label: "Red", value: "#ef4444" },
  { label: "Orange", value: "#f97316" },
  { label: "Amber", value: "#f59e0b" },
  { label: "Green", value: "#22c55e" },
  { label: "Teal", value: "#14b8a6" },
  { label: "Blue", value: "#3b82f6" },
  { label: "Indigo", value: "#6366f1" },
  { label: "Purple", value: "#a855f7" },
  { label: "Pink", value: "#ec4899" },
];

const HIGHLIGHT_COLORS = [
  { label: "None", value: "" },
  { label: "Yellow", value: "#fef08a" },
  { label: "Green", value: "#bbf7d0" },
  { label: "Blue", value: "#bfdbfe" },
  { label: "Pink", value: "#fbcfe8" },
  { label: "Purple", value: "#e9d5ff" },
  { label: "Orange", value: "#fed7aa" },
  { label: "Grey", value: "#e5e7eb" },
];

/**
 * Typeable font-family combobox — user can start typing to filter
 * the list, hit Enter to commit the typed value as a raw CSS
 * font-family (so custom OS-installed fonts work without a preset),
 * or click a match from the dropdown.
 */
/**
 * Build a virtual anchor rect that combines the horizontal position
 * of the input field with the vertical bottom of the entire ribbon.
 * Result: the popup drops out of the bottom of the whole toolbar,
 * aligned to the field's left/right edges — never covering adjacent
 * groups (Paragraph / Styles / Editing) the way it did when
 * anchored to the field alone.
 */
function makeFieldBelowRibbonAnchor(
  fieldRef: RefObject<HTMLElement | null>,
  ribbonRef: RefObject<HTMLElement | null> | null,
) {
  return () => {
    const field = fieldRef.current;
    const ribbon = ribbonRef?.current ?? null;
    if (!field) return null;
    return {
      getBoundingClientRect: () => {
        const fieldRect = field.getBoundingClientRect();
        const ribbonRect = ribbon
          ? ribbon.getBoundingClientRect()
          : fieldRect;
        const bottom = ribbonRect.bottom;
        return {
          x: fieldRect.left,
          y: bottom - 1,
          left: fieldRect.left,
          right: fieldRect.right,
          top: bottom - 1,
          bottom,
          width: fieldRect.width,
          height: 1,
          toJSON: () => ({}),
        };
      },
    };
  };
}

function FontFamilyPicker({
  editor,
  current,
}: {
  editor: Editor;
  current: string;
}) {
  const ui = useUiText();

  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState<string | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const ribbonRef = useContext(RibbonAnchorContext);
  // Ref reads happen inside the callback we return, which Base UI
  // invokes at open time — not during render — so the react-hooks/refs
  // rule's warning is a false positive here.
  // eslint-disable-next-line react-hooks/refs
  const virtualAnchor = makeFieldBelowRibbonAnchor(anchorRef, ribbonRef);
  const currentLabel =
    FONT_FAMILIES.find((f) => f.value === current)?.label ??
    (current ? current.split(",")[0].replace(/["']/g, "") : "Default");
  const display = typing !== null ? typing : currentLabel;

  const apply = (value: string) => {
    if (!value || value === "Default") {
      editor.chain().focus().unsetFontFamily().run();
    } else {
      editor.chain().focus().setFontFamily(value).run();
    }
  };

  // Filter + sort so what the user typed jumps to the top of the
  // list: exact match first, then starts-with, then contains.
  const filtered = typing
    ? FONT_FAMILIES.filter((f) =>
        f.label.toLowerCase().includes(typing.toLowerCase().trim()),
      ).sort((a, b) => {
        const q = typing.toLowerCase().trim();
        const rank = (label: string) => {
          const lower = label.toLowerCase();
          if (lower === q) return 0;
          if (lower.startsWith(q)) return 1;
          return 2;
        };
        return rank(a.label) - rank(b.label);
      })
    : FONT_FAMILIES;

  const grouped = filtered.reduce<Record<string, typeof FONT_FAMILIES>>(
    (acc, f) => {
      const key = f.group ?? "General";
      if (!acc[key]) acc[key] = [];
      acc[key].push(f);
      return acc;
    },
    {},
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setTyping(null);
      }}
    >
      <div
        ref={anchorRef}
        className="relative inline-flex h-8 w-32 items-center rounded-md border border-input bg-background text-sm transition focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30 sm:w-44"
      >
        <input
          value={display}
          onFocus={(e) => {
            setOpen(true);
            e.target.select();
          }}
          onChange={(e) => {
            setTyping(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const raw = typing ?? currentLabel;
              const match = FONT_FAMILIES.find(
                (f) => f.label.toLowerCase() === raw.toLowerCase().trim(),
              );
              apply(match ? match.value : raw.trim());
              setTyping(null);
              setOpen(false);
            }
            if (e.key === "Escape") {
              setTyping(null);
              setOpen(false);
            }
          }}
          onBlur={() => setTyping(null)}
          placeholder={ui("Font")}
          className="h-full w-full flex-1 rounded-md bg-transparent px-2 text-foreground outline-none placeholder:text-muted-foreground"
          style={current ? { fontFamily: current } : undefined}
          aria-label={ui("Font family")}
        />
        <Popover.Trigger
          onClick={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
          aria-label={ui("Open font list")}
        >
          <ChevronDown className="size-3.5" />
        </Popover.Trigger>
      </div>
      <Popover.Portal>
        <Popover.Positioner
          sideOffset={4}
          align="start"
          side="bottom"
          anchor={virtualAnchor}
        >
          <Popover.Popup className="scrollbar-hide z-50 max-h-96 w-[var(--anchor-width)] min-w-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
            {typing ? (
              // Flat list, sorted by match rank — Word-style typeahead.
              <div>
                {filtered.map((f) => (
                  <button
                    key={f.label}
                    type="button"
                    onClick={() => {
                      apply(f.value);
                      setTyping(null);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
                      current === f.value && "bg-primary/10 text-primary",
                    )}
                    style={f.value ? { fontFamily: f.value } : undefined}
                  >
                    {f.label}
                    {current === f.value && (
                      <Check className="ml-auto size-3.5 text-primary" />
                    )}
                  </button>
                ))}
                {filtered.length === 0 && (
                  <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                    {ui("No preset — press Enter to use")}{" "}
                    <span className="font-mono">{typing}</span>
                  </p>
                )}
              </div>
            ) : (
              Object.entries(grouped).map(([group, items]) => (
                <div key={group}>
                  <p className="px-2 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {group}
                  </p>
                  {items.map((f) => (
                    <button
                      key={f.label}
                      type="button"
                      onClick={() => {
                        apply(f.value);
                        setTyping(null);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
                        current === f.value && "bg-primary/10 text-primary",
                      )}
                      style={f.value ? { fontFamily: f.value } : undefined}
                    >
                      {f.label}
                      {current === f.value && (
                        <Check className="ml-auto size-3.5 text-primary" />
                      )}
                    </button>
                  ))}
                </div>
              ))
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * Typeable font-size combo — accepts any number (Enter commits),
 * or click a preset from the dropdown. Supports fractional sizes
 * like 13.5. Blank input + Enter → clear (default).
 */
function FontSizePicker({
  editor,
  current,
}: {
  editor: Editor;
  current: string;
}) {
  const ui = useUiText();

  const [open, setOpen] = useState(false);
  // `typing` is null when the user isn't actively editing. Display
  // derives from the current selection in that case so the input
  // always shows the live font size on first paint / on close.
  const [typing, setTyping] = useState<string | null>(null);
  const displayedNumber = (current || "14").replace(/px$/, "");
  const display = typing !== null ? typing : displayedNumber;
  const anchorRef = useRef<HTMLDivElement>(null);
  const ribbonRef = useContext(RibbonAnchorContext);
  // Ref reads happen inside the callback we return, which Base UI
  // invokes at open time — not during render — so the react-hooks/refs
  // rule's warning is a false positive here.
  // eslint-disable-next-line react-hooks/refs
  const virtualAnchor = makeFieldBelowRibbonAnchor(anchorRef, ribbonRef);
  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed === "0") {
      editor.chain().focus().unsetFontSize().run();
      return;
    }
    const asNumber = Number.parseInt(trimmed, 10);
    if (Number.isNaN(asNumber) || asNumber < 1) return;
    // Match the 2-digit input cap on the commit side too so pasted
    // values also stay within 1–99.
    editor
      .chain()
      .focus()
      .setFontSize(`${Math.min(99, Math.max(1, asNumber))}px`)
      .run();
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setTyping(null);
      }}
    >
      <div
        ref={anchorRef}
        className="relative inline-flex h-8 w-16 items-center rounded-md border border-input bg-background text-sm transition focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30"
      >
        <input
          value={display}
          onFocus={(e) => {
            setOpen(true);
            e.target.select();
          }}
          onChange={(e) => {
            // Allow only digits, cap at two chars (max = 99). Empty
            // string is preserved so the user can clear the field
            // and Enter to reset to Default.
            const digits = e.target.value.replace(/[^\d]/g, "").slice(0, 2);
            setTyping(digits);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit(typing ?? displayedNumber);
              setTyping(null);
              setOpen(false);
            }
            if (e.key === "Escape") {
              setTyping(null);
              setOpen(false);
            }
          }}
          onBlur={() => {
            if (typing !== null) commit(typing);
            setTyping(null);
          }}
          inputMode="numeric"
          maxLength={2}
          className="h-full w-full rounded-md bg-transparent px-2 text-foreground outline-none"
          aria-label={ui("Font size")}
        />
        <Popover.Trigger
          onClick={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
          aria-label={ui("Open size list")}
        >
          <ChevronDown className="size-3.5" />
        </Popover.Trigger>
      </div>
      <Popover.Portal>
        <Popover.Positioner
          sideOffset={4}
          align="start"
          side="bottom"
          anchor={virtualAnchor}
        >
          <Popover.Popup className="scrollbar-hide z-50 max-h-80 w-20 min-w-20 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
            <button
              type="button"
              onClick={() => {
                editor.chain().focus().unsetFontSize().run();
                setTyping(null);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center justify-center rounded-md px-2 py-1.5 text-xs transition hover:bg-muted",
                current === "" && "bg-primary/10 text-primary",
              )}
            >
              {ui("Default")}</button>
            {FONT_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => {
                  editor.chain().focus().setFontSize(size).run();
                  setTyping(null);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-center rounded-md px-2 py-1.5 text-sm transition hover:bg-muted",
                  current === size && "bg-primary/10 text-primary",
                )}
              >
                {size.replace(/px$/, "")}
              </button>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function LineHeightPicker({
  editor,
  current,
}: {
  editor: Editor;
  current: string;
}) {
  const ui = useUiText();

  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-md text-sm transition",
          current
            ? "bg-primary/10 text-primary"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
        title={ui("Line spacing")}
        aria-label={ui("Line spacing")}
      >
        <Rows4 className="size-4" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start">
          <Popover.Popup className="z-50 min-w-32 rounded-lg border border-border bg-popover p-1 shadow-lg">
            <p className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {ui("Line spacing")}</p>
            <button
              type="button"
              onClick={() => {
                editor.chain().focus().unsetLineHeight().run();
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
                current === "" && "bg-primary/10 text-primary",
              )}
            >
              {ui("Default")}</button>
            {LINE_HEIGHTS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  editor.chain().focus().setLineHeight(value).run();
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
                  current === value && "bg-primary/10 text-primary",
                )}
              >
                {ui(value)}
              </button>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * Space-before / space-after / hanging-indent picker for the Layout
 * ribbon. Values pass through as CSS lengths ("0.5rem", "12px") so
 * the ParagraphSpacing extension can re-emit them verbatim.
 */
const SPACING_STEPS = [
  { label: "None", value: "" },
  { label: "Small", value: "0.5rem" },
  { label: "Medium", value: "1rem" },
  { label: "Large", value: "1.5rem" },
  { label: "Extra large", value: "2.5rem" },
];

const HANGING_STEPS = [
  { label: "None", value: "" },
  { label: "Small", value: "0.5rem" },
  { label: "Medium", value: "1rem" },
  { label: "Large", value: "1.5rem" },
  { label: "Extra large", value: "2rem" },
];

/**
 * Image size picker. Only enabled while the caret is inside an image
 * node; hard-coded 25/50/75/100% presets keep the affordance quick.
 * Fine-grained resize (drag handles) is a future follow-up.
 */
const IMAGE_WIDTHS = ["25%", "50%", "75%", "100%"];

function ImageSizeMenu({ editor }: { editor: Editor }) {
  const ui = useUiText();

  const isImage = editor.isActive("image");
  const current =
    (editor.getAttributes("image").width as string | undefined) ?? "";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={!isImage}
        className={cn(
          "inline-flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[10px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40",
          isImage && current && "bg-primary/10 text-primary",
        )}
        title={ui("Image size")}
        aria-label={ui("Image size")}
      >
        <Ruler className="size-5" />
        <span className="max-w-16 truncate text-center leading-tight">
          {ui("Size")}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Width preset")}</div>
        {IMAGE_WIDTHS.map((w) => (
          <DropdownMenuItem
            key={w}
            onClick={() => editor.chain().focus().setImageWidth(w).run()}
            className={cn(current === w && "bg-primary/10 text-primary")}
          >
            {ui(w)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => {
            const existing =
              (editor.getAttributes("image").caption as string | undefined) ?? "";
            const next = window.prompt("Image caption:", existing);
            if (next === null) return;
            editor.chain().focus().setImageCaption(next).run();
          }}
        >
          {ui("Edit caption…")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Small picker so users can flip between citation styles per doc
 * without leaving the ribbon. The choice drives both the insert
 * menu preview and the appended bibliography.
 */
const CITATION_STYLES = [
  { key: "apa" as const, label: "APA" },
  { key: "mla" as const, label: "MLA" },
  { key: "ieee" as const, label: "IEEE" },
  { key: "chicago" as const, label: "Chicago" },
];

const PAPER_SIZES = ["Letter", "A4", "Legal", "A5"] as const;
const ORIENTATIONS = ["portrait", "landscape"] as const;
const MARGIN_PRESETS = ["narrow", "normal", "wide"] as const;

function PageSizeMenu({
  editor,
  current,
}: {
  editor: Editor;
  current: string;
}) {
  const ui = useUiText();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[10px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
        title={ui("Paper size")}
        aria-label={ui("Paper size")}
      >
        <Columns3 className="size-5" />
        <span className="max-w-16 truncate text-center leading-tight">
          {current}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-32">
        {PAPER_SIZES.map((s) => (
          <DropdownMenuItem
            key={s}
            onClick={() => editor.chain().setPaperSize(s).run()}
            className={cn(current === s && "bg-primary/10 text-primary")}
          >
            {ui(s)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PageOrientationMenu({
  editor,
  current,
}: {
  editor: Editor;
  current: string;
}) {
  const ui = useUiText();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[10px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
        title={ui("Orientation")}
        aria-label={ui("Orientation")}
      >
        <Rows4 className="size-5" />
        <span className="max-w-16 truncate text-center leading-tight capitalize">
          {current}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-32">
        {ORIENTATIONS.map((o) => (
          <DropdownMenuItem
            key={o}
            onClick={() => editor.chain().setOrientation(o).run()}
            className={cn(
              "capitalize",
              current === o && "bg-primary/10 text-primary",
            )}
          >
            {ui(o)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PageMarginMenu({
  editor,
  current,
}: {
  editor: Editor;
  current: string;
}) {
  const ui = useUiText();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[10px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
        title={ui("Margins")}
        aria-label={ui("Margins")}
      >
        <Rows3 className="size-5" />
        <span className="max-w-16 truncate text-center leading-tight capitalize">
          {current}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-32">
        {MARGIN_PRESETS.map((m) => (
          <DropdownMenuItem
            key={m}
            onClick={() => editor.chain().setMargin(m).run()}
            className={cn(
              "capitalize",
              current === m && "bg-primary/10 text-primary",
            )}
          >
            {ui(m)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CitationStylePicker({
  style,
  onChange,
}: {
  style: "apa" | "mla" | "ieee" | "chicago";
  onChange: (next: "apa" | "mla" | "ieee" | "chicago") => void;
}) {
  const ui = useUiText();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[10px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
        title={ui("Citation style")}
        aria-label={ui("Citation style")}
      >
        <ClipboardList className="size-5" />
        <span className="max-w-16 truncate text-center leading-tight">
          {style.toUpperCase()}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-32">
        {CITATION_STYLES.map((s) => (
          <DropdownMenuItem
            key={s.key}
            onClick={() => onChange(s.key)}
            className={cn(style === s.key && "bg-primary/10 text-primary")}
          >
            {ui(s.label)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * References-ribbon dropdown that lists every citable source in the
 * caller's workspace. Selecting one inserts an inline formatted
 * citation (APA-style "(Author, YYYY)" by default) at the cursor.
 */
function CitationInsertMenu({
  editor,
  workspaceId,
  style,
}: {
  editor: Editor;
  workspaceId: Id<"workspaces"> | null;
  style: "apa" | "mla" | "ieee" | "chicago";
}) {
  const ui = useUiText();

  const rendered = useQuery(
    api.citations.renderAll,
    workspaceId ? { workspaceId, style } : "skip",
  );
  const disabled = !workspaceId || rendered === undefined;
  const items = rendered ?? [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled || items.length === 0}
        className={cn(
          "inline-flex h-14 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[10px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40",
        )}
        title={
          !workspaceId
            ? ui("Move this document into a workspace to insert citations.")
            : items.length === 0
              ? ui("No sources in this workspace yet.")
              : ui("Insert citation")
        }
        aria-label={ui("Insert citation")}
      >
        <ClipboardType className="size-5" />
        <span className="max-w-16 truncate text-center leading-tight">
          {ui("Insert")}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 min-w-72 overflow-y-auto">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {style.toUpperCase()} — {items.length}{ui(" source")}{items.length === 1 ? "" : "s"}
        </div>
        {items.map((item) => (
          <DropdownMenuItem
            key={item.sourceId}
            onClick={() => {
              editor.chain().focus().insertContent(item.inText).run();
              toast.success(`Inserted ${item.inText}`);
            }}
            className="flex-col items-start gap-0.5"
          >
            <span className="text-sm font-medium">{item.inText}</span>
            <span className="max-w-64 truncate text-[11px] text-muted-foreground">
              {item.bibliography}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Review-ribbon tile that creates a comment thread on the current
 * text selection. Server assigns the thread body; we generate the
 * threadId client-side so we can apply the `comment` mark in the
 * same transaction the server row is created (avoiding the "mark
 * exists but the thread hasn't loaded yet" flash).
 */
function AddCommentTile({
  editor,
  documentId,
}: {
  editor: Editor;
  documentId: Id<"documents">;
}) {
  const ui = useUiText();

  const create = useMutation(api.comments.createThread);
  const hasSelection =
    editor.state.selection.from !== editor.state.selection.to;
  return (
    <RTile
      onClick={() => {
        if (!hasSelection) {
          toast.error("Select some text first.");
          return;
        }
        const body = window.prompt("Comment:");
        if (!body || !body.trim()) return;
        const threadId = `t_${Math.random().toString(36).slice(2, 10)}`;
        const { from, to } = editor.state.selection;
        const quote = editor.state.doc.textBetween(from, to, " ").slice(0, 200);
        editor.chain().focus().setComment(threadId).run();
        void create({
          documentId,
          threadId,
          body: body.trim(),
          quote,
        }).catch((err) => {
          // Roll back the mark if the server rejects the thread.
          editor.chain().focus().unsetComment(threadId).run();
          toast.error(errorMessage(err, "Comment failed."));
        });
        toast.success("Comment added.");
      }}
      label={ui("Comment")}
      icon={MessageSquare}
      disabled={!hasSelection}
    />
  );
}

/**
 * Import citations from a raw RIS / BibTeX blob. Opens a file
 * picker (any text file) and pipes the contents through the
 * `citationImport.importRefs` mutation. Auto-detects the format.
 */
function CitationImportTile({
  workspaceId,
}: {
  workspaceId: Id<"workspaces"> | null;
}) {
  const ui = useUiText();

  const importRefs = useMutation(api.citationImport.importRefs);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".ris,.bib,.bibtex,text/plain"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file || !workspaceId) return;
          const text = await file.text();
          const t = toast.loading(`Importing ${file.name}…`);
          try {
            const { inserted, skipped, duplicates, trimmed, format } =
              await importRefs({ workspaceId, text });
            if (format === "unknown") {
              toast.error(
                "Couldn't detect RIS or BibTeX in that file.",
                { id: t },
              );
              return;
            }
            const notes: string[] = [];
            if (skipped > 0) notes.push(`${skipped} skipped (no title)`);
            if (duplicates > 0)
              notes.push(`${duplicates} duplicate DOI${duplicates === 1 ? "" : "s"}`);
            if (trimmed > 0)
              notes.push(
                `${trimmed} trimmed — split the file to import more`,
              );
            toast.success(
              `Imported ${inserted} ${format.toUpperCase()} source${inserted === 1 ? "" : "s"}${notes.length > 0 ? ` (${notes.join("; ")})` : ""}.`,
              { id: t },
            );
          } catch (err) {
            toast.error(
              errorMessage(err, "Import failed."),
              { id: t },
            );
          }
        }}
      />
      <RTile
        onClick={() => {
          if (!workspaceId) {
            toast.info(
              "Move this document into a workspace to import citations.",
            );
            return;
          }
          inputRef.current?.click();
        }}
        label={ui("Import RIS/BibTeX")}
        icon={ClipboardPaste}
      />
    </>
  );
}

/**
 * "Insert bibliography" — appends the rendered reference list for
 * the CURRENT document (sources actually cited in the body,
 * ordered by first appearance so IEEE numbering is meaningful).
 */
function BibliographyInsertTile({
  editor,
  documentId,
  style,
}: {
  editor: Editor;
  documentId: Id<"documents">;
  style: "apa" | "mla" | "ieee" | "chicago";
}) {
  const ui = useUiText();

  const rendered = useQuery(api.citations.renderForDocument, {
    documentId,
    style,
  });
  const disabled = rendered === undefined;
  return (
    <RTile
      onClick={() => {
        const items = rendered ?? [];
        if (items.length === 0) {
          toast.info("No citations found in the document yet.");
          return;
        }
        const heading = "References";
        const chain = editor.chain().focus();
        chain.insertContent({
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: heading }],
        });
        items.forEach((item, i) => {
          const prefix = style === "ieee" ? `[${i + 1}] ` : "";
          chain.insertContent({
            type: "paragraph",
            content: [{ type: "text", text: `${prefix}${item.bibliography}` }],
          });
        });
        chain.run();
        toast.success(`Inserted ${items.length}-entry bibliography.`);
      }}
      label={disabled ? ui("Insert…") : ui("Insert bibliography")}
      icon={ClipboardPaste}
      disabled={disabled}
    />
  );
}

function ParagraphSpacingMenu({ editor }: { editor: Editor }) {
  const ui = useUiText();

  const currentBefore =
    ((editor.getAttributes("paragraph").spaceBefore as string) ||
      (editor.getAttributes("heading").spaceBefore as string) ||
      "") ?? "";
  const currentAfter =
    ((editor.getAttributes("paragraph").spaceAfter as string) ||
      (editor.getAttributes("heading").spaceAfter as string) ||
      "") ?? "";
  const currentHanging =
    ((editor.getAttributes("paragraph").hangingIndent as string) ||
      (editor.getAttributes("heading").hangingIndent as string) ||
      "") ?? "";
  const active = Boolean(currentBefore || currentAfter || currentHanging);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-md text-sm transition",
          active
            ? "bg-primary/10 text-primary"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
        title={ui("Paragraph spacing")}
        aria-label={ui("Paragraph spacing")}
      >
        <Ruler className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Space before")}</div>
        {SPACING_STEPS.map((step) => (
          <DropdownMenuItem
            key={`b-${step.label}`}
            onClick={() =>
              step.value
                ? editor.chain().focus().setSpaceBefore(step.value).run()
                : editor.chain().focus().unsetSpaceBefore().run()
            }
            className={cn(currentBefore === step.value && "bg-primary/10 text-primary")}
          >
            {ui(step.label)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Space after")}</div>
        {SPACING_STEPS.map((step) => (
          <DropdownMenuItem
            key={`a-${step.label}`}
            onClick={() =>
              step.value
                ? editor.chain().focus().setSpaceAfter(step.value).run()
                : editor.chain().focus().unsetSpaceAfter().run()
            }
            className={cn(currentAfter === step.value && "bg-primary/10 text-primary")}
          >
            {ui(step.label)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Hanging indent")}</div>
        {HANGING_STEPS.map((step) => (
          <DropdownMenuItem
            key={`h-${step.label}`}
            onClick={() =>
              step.value
                ? editor.chain().focus().setHangingIndent(step.value).run()
                : editor.chain().focus().unsetHangingIndent().run()
            }
            className={cn(currentHanging === step.value && "bg-primary/10 text-primary")}
          >
            {ui(step.label)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ColorPicker({
  editor,
  current,
  kind,
  label,
}: {
  editor: Editor;
  current: string;
  kind: "color" | "highlight";
  label: string;
}) {
 const ui=useUiText();

  const [open, setOpen] = useState(false);
  const swatches = kind === "color" ? TEXT_COLORS : HIGHLIGHT_COLORS;
  const Icon = kind === "color" ? Palette : Highlighter;
  const apply = (value: string) => {
    if (kind === "color") {
      if (value === "") editor.chain().focus().unsetColor().run();
      else editor.chain().focus().setColor(value).run();
    } else {
      if (value === "") editor.chain().focus().unsetHighlight().run();
      else editor.chain().focus().toggleHighlight({ color: value }).run();
    }
    setOpen(false);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-md text-sm transition",
          current
            ? "bg-primary/10 text-primary"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
        aria-label={ui(label)}
        title={ui(label)}
      >
        <Icon className="size-4" />
        {current && (
          <span
            className="ml-0.5 inline-block size-1.5 rounded-full"
            style={{ backgroundColor: current }}
          />
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start">
          <Popover.Popup className="z-50 grid w-52 grid-cols-7 gap-1 rounded-lg border border-border bg-popover p-2 shadow-lg">
            {swatches.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => apply(s.value)}
                title={ui(s.label)}
                aria-label={ui(s.label)}
                className={cn(
                  "size-6 rounded-md border border-border transition hover:scale-110",
                  current === s.value && "ring-2 ring-primary",
                )}
                style={{ backgroundColor: s.value || "transparent" }}
              />
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────

function bumpFontSize(editor: Editor, current: string, delta: number) {
  const currentPx = Number.parseInt(current || "14", 10);
  const next = Math.min(120, Math.max(6, currentPx + delta));
  editor.chain().focus().setFontSize(`${next}px`).run();
}

export function insertLinkPrompt(editor: Editor) {
  if (typeof window === "undefined") return;
  const url = window.prompt("Link URL:");
  if (!url) return;
  try {
    const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    editor
      .chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: parsed.href })
      .run();
  } catch {
    toast.error("That doesn't look like a valid URL.");
  }
}
