"use client";

import { Popover } from "@base-ui/react/popover";
import type { Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Braces,
  ChevronDown,
  Code,
  Columns3,
  Eraser,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Merge,
  Minus,
  Palette,
  Quote,
  Redo,
  Rows3,
  Rows4,
  Strikethrough,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Table as TableIcon,
  Trash2,
  Underline,
  Undo,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Editor toolbar — Word-like typography controls stacked in two rows:
 *   Row 1: heading level · font family · font size · font color · highlight
 *   Row 2: bold / italic / underline / strike / code / super/sub · lists ·
 *          alignment · link · table · clear-formatting · undo/redo
 * A third contextual row appears when the caret is inside a table.
 */

type BtnProps = {
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  label: string;
  children: React.ReactNode;
};

function TBtn({ onClick, active, disabled, label, children }: BtnProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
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

function Divider() {
  return <div className="mx-1 h-5 w-px bg-border" />;
}

// ─── Font choices ─────────────────────────────────────────────────

/**
 * Font list. Serif / sans / mono groups mirror the recommendation
 * in the editor spec. Loading of these fonts is handled by the
 * host page (Next `next/font` loader for the top three; the rest
 * are OS-installed system fonts).
 */
const FONT_FAMILIES: { label: string; value: string; group?: string }[] = [
  { label: "Default", value: "", group: "General" },
  // Sans-serif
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
  // Serif
  { label: "Merriweather", value: "Merriweather, Georgia, serif", group: "Serif" },
  { label: "Georgia", value: "Georgia, serif", group: "Serif" },
  { label: "Times New Roman", value: "'Times New Roman', Times, serif", group: "Serif" },
  { label: "EB Garamond", value: '"EB Garamond", Georgia, serif', group: "Serif" },
  { label: "Libre Baskerville", value: '"Libre Baskerville", Georgia, serif', group: "Serif" },
  { label: "Lora", value: "Lora, Georgia, serif", group: "Serif" },
  // Monospace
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

// ─── Component ────────────────────────────────────────────────────

export function EditorToolbar({ editor }: { editor: Editor | null }) {
  // Re-render on selection changes so `editor.isActive(...)` reflects
  // the current cursor context. `selectionUpdate` fires on both
  // cursor movement AND mark/attribute changes at the cursor, so the
  // `transaction` listener would be a redundant per-keystroke bump.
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
        className="h-20 rounded-xl border border-border bg-card"
        aria-hidden
      />
    );
  }

  const insertTable = () => {
    editor
      .chain()
      .focus()
      .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
      .run();
  };

  const currentBlockLabel = editor.isActive("heading", { level: 1 })
    ? "Heading 1"
    : editor.isActive("heading", { level: 2 })
      ? "Heading 2"
      : editor.isActive("heading", { level: 3 })
        ? "Heading 3"
        : editor.isActive("heading", { level: 4 })
          ? "Heading 4"
          : editor.isActive("heading", { level: 5 })
            ? "Heading 5"
            : editor.isActive("heading", { level: 6 })
              ? "Heading 6"
              : editor.isActive("codeBlock")
                ? "Code block"
                : editor.isActive("blockquote")
                  ? "Quote"
                  : "Paragraph";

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

  const clearFormatting = () => {
    editor.chain().focus().clearNodes().unsetAllMarks().run();
  };

  const inTable = editor.isActive("table");

  return (
    <div className="sticky top-14 z-10 flex flex-col gap-1 rounded-xl border border-border bg-card/95 px-2 py-1.5 backdrop-blur lg:top-0">
      {/* ── Row 1: typography ─────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-1">
        <BlockPicker
          editor={editor}
          currentLabel={currentBlockLabel}
        />

        <Divider />

        <FontFamilyPicker editor={editor} current={currentFontFamily} />
        <FontSizePicker editor={editor} current={currentFontSize} />

        <Divider />

        <ColorPicker
          editor={editor}
          current={currentColor}
          kind="color"
          label="Text color"
        />
        <ColorPicker
          editor={editor}
          current={currentHighlight}
          kind="highlight"
          label="Highlight"
        />

        <Divider />

        <LineHeightPicker editor={editor} current={currentLineHeight} />

        <Divider />

        <TBtn
          onClick={() => editor.chain().focus().toggleSubscript().run()}
          active={editor.isActive("subscript")}
          label="Subscript"
        >
          <SubscriptIcon className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleSuperscript().run()}
          active={editor.isActive("superscript")}
          label="Superscript"
        >
          <SuperscriptIcon className="size-4" />
        </TBtn>

        <TBtn onClick={clearFormatting} label="Clear formatting">
          <Eraser className="size-4" />
        </TBtn>

        <div className="ms-auto flex items-center gap-1">
          <TBtn
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            label="Undo"
          >
            <Undo className="size-4" />
          </TBtn>
          <TBtn
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            label="Redo"
          >
            <Redo className="size-4" />
          </TBtn>
        </div>
      </div>

      {/* ── Row 2: marks + blocks ─────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-1 border-t border-border pt-1.5">
        <TBtn
          onClick={() => editor.chain().focus().toggleBold().run()}
          active={editor.isActive("bold")}
          label="Bold (Ctrl+B)"
        >
          <Bold className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleItalic().run()}
          active={editor.isActive("italic")}
          label="Italic (Ctrl+I)"
        >
          <Italic className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          active={editor.isActive("underline")}
          label="Underline (Ctrl+U)"
        >
          <Underline className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleStrike().run()}
          active={editor.isActive("strike")}
          label="Strikethrough"
        >
          <Strikethrough className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleCode().run()}
          active={editor.isActive("code")}
          label="Inline code"
        >
          <Code className="size-4" />
        </TBtn>

        <Divider />

        <TBtn
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          active={editor.isActive("bulletList")}
          label="Bullet list"
        >
          <List className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          active={editor.isActive("orderedList")}
          label="Numbered list"
        >
          <ListOrdered className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleTaskList().run()}
          active={editor.isActive("taskList")}
          label="Checklist"
        >
          <ListChecks className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          active={editor.isActive("blockquote")}
          label="Quote"
        >
          <Quote className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          active={editor.isActive("codeBlock")}
          label="Code block"
        >
          <Braces className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
          label="Horizontal rule"
        >
          <Minus className="size-4" />
        </TBtn>

        <Divider />

        <TBtn
          onClick={() => editor.chain().focus().setTextAlign("left").run()}
          active={editor.isActive({ textAlign: "left" })}
          label="Align left"
        >
          <AlignLeft className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().setTextAlign("center").run()}
          active={editor.isActive({ textAlign: "center" })}
          label="Align center"
        >
          <AlignCenter className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().setTextAlign("right").run()}
          active={editor.isActive({ textAlign: "right" })}
          label="Align right"
        >
          <AlignRight className="size-4" />
        </TBtn>
        <TBtn
          onClick={() =>
            editor.chain().focus().setTextAlign("justify").run()
          }
          active={editor.isActive({ textAlign: "justify" })}
          label="Justify"
        >
          <AlignJustify className="size-4" />
        </TBtn>

        <Divider />

        <LinkButton editor={editor} />
        <TBtn onClick={insertTable} label="Insert table">
          <TableIcon className="size-4" />
        </TBtn>
      </div>

      {inTable && <TableSubToolbar editor={editor} />}
    </div>
  );
}

// ─── Pickers ──────────────────────────────────────────────────────

/**
 * Block-level picker: paragraph / H1 / H2 / H3 in a single dropdown.
 * Keeps the toolbar tighter than three separate heading buttons.
 */
function BlockPicker({
  editor,
  currentLabel,
}: {
  editor: Editor;
  currentLabel: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={cn(
          "inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground",
          "min-w-28",
        )}
      >
        <span className="flex items-center gap-1.5">
          {currentLabel === "Heading 1" && <Heading1 className="size-4" />}
          {currentLabel === "Heading 2" && <Heading2 className="size-4" />}
          {currentLabel === "Heading 3" && <Heading3 className="size-4" />}
          {currentLabel === "Heading 4" && <Heading4 className="size-4" />}
          {currentLabel === "Heading 5" && <Heading5 className="size-4" />}
          {currentLabel === "Heading 6" && <Heading6 className="size-4" />}
          <span className="font-medium text-foreground">{currentLabel}</span>
        </span>
        <ChevronDown className="ml-auto size-3.5" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start">
          <Popover.Popup className="z-50 min-w-48 rounded-lg border border-border bg-popover p-1 shadow-lg">
            <PickerRow
              label="Paragraph"
              active={
                !editor.isActive("heading") &&
                !editor.isActive("codeBlock") &&
                !editor.isActive("blockquote") &&
                editor.isActive("paragraph")
              }
              onSelect={() => {
                editor.chain().focus().setParagraph().run();
                setOpen(false);
              }}
            />
            {([1, 2, 3, 4, 5, 6] as const).map((level) => (
              <PickerRow
                key={level}
                label={`Heading ${level}`}
                active={editor.isActive("heading", { level })}
                onSelect={() => {
                  editor
                    .chain()
                    .focus()
                    .toggleHeading({ level })
                    .run();
                  setOpen(false);
                }}
              />
            ))}
            <PickerRow
              label="Quote"
              active={editor.isActive("blockquote")}
              onSelect={() => {
                editor.chain().focus().toggleBlockquote().run();
                setOpen(false);
              }}
            />
            <PickerRow
              label="Code block"
              active={editor.isActive("codeBlock")}
              onSelect={() => {
                editor.chain().focus().toggleCodeBlock().run();
                setOpen(false);
              }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function FontFamilyPicker({
  editor,
  current,
}: {
  editor: Editor;
  current: string;
}) {
  const [open, setOpen] = useState(false);
  const currentLabel =
    FONT_FAMILIES.find((f) => f.value === current)?.label ?? "Custom";

  // Group fonts by category so the dropdown reads like Word.
  const grouped = FONT_FAMILIES.reduce<
    Record<string, typeof FONT_FAMILIES>
  >((acc, f) => {
    const key = f.group ?? "General";
    if (!acc[key]) acc[key] = [];
    acc[key].push(f);
    return acc;
  }, {});

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={cn(
          "inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground",
          "min-w-32 md:min-w-40",
        )}
        title="Font family"
      >
        <span className="truncate font-medium text-foreground">
          {currentLabel}
        </span>
        <ChevronDown className="ml-auto size-3.5 shrink-0" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start">
          <Popover.Popup className="z-50 max-h-96 w-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
            {Object.entries(grouped).map(([group, items]) => (
              <div key={group}>
                <p className="px-2 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {group}
                </p>
                {items.map((f) => (
                  <button
                    key={f.label}
                    type="button"
                    onClick={() => {
                      if (f.value === "") {
                        editor.chain().focus().unsetFontFamily().run();
                      } else {
                        editor.chain().focus().setFontFamily(f.value).run();
                      }
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
                      current === f.value && "bg-primary/10 text-primary",
                    )}
                    style={f.value ? { fontFamily: f.value } : undefined}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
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
        title="Line spacing"
        aria-label="Line spacing"
      >
        <Rows4 className="size-4" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start">
          <Popover.Popup className="z-50 min-w-32 rounded-lg border border-border bg-popover p-1 shadow-lg">
            <p className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Line spacing
            </p>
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
              Default
            </button>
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
                {value}
              </button>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function FontSizePicker({
  editor,
  current,
}: {
  editor: Editor;
  current: string;
}) {
  const [open, setOpen] = useState(false);
  const displayed = current || "14";
  const displayedNumber = displayed.replace(/px$/, "");
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={cn(
          "inline-flex h-8 min-w-14 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground",
        )}
        title="Font size"
      >
        <span className="font-medium text-foreground">{displayedNumber}</span>
        <ChevronDown className="ml-auto size-3.5" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start">
          <Popover.Popup className="z-50 max-h-80 w-24 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
            <button
              type="button"
              onClick={() => {
                editor.chain().focus().unsetFontSize().run();
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center justify-center rounded-md px-2 py-1.5 text-left text-xs transition hover:bg-muted",
                current === "" && "bg-primary/10 text-primary",
              )}
            >
              Default
            </button>
            {FONT_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => {
                  editor.chain().focus().setFontSize(size).run();
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-center rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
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
        aria-label={label}
        title={label}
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
                title={s.label}
                aria-label={s.label}
                className={cn(
                  "size-6 rounded-md border border-border transition hover:scale-110",
                  current === s.value && "ring-2 ring-primary",
                )}
                style={{
                  backgroundColor: s.value || "transparent",
                  backgroundImage: s.value
                    ? undefined
                    : "linear-gradient(135deg, transparent 45%, hsl(var(--destructive)) 45% 55%, transparent 55%)",
                }}
              />
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function PickerRow({
  label,
  active,
  onSelect,
}: {
  label: string;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
        active && "bg-primary/10 text-primary",
      )}
    >
      {label}
    </button>
  );
}

// ─── Table sub-toolbar (unchanged from before) ────────────────────

function TableSubToolbar({ editor }: { editor: Editor }) {
  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-border pt-1.5">
      <span className="ps-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Table
      </span>
      <Divider />
      <TBtn
        onClick={() => editor.chain().focus().addColumnBefore().run()}
        disabled={!editor.can().addColumnBefore()}
        label="Column before"
      >
        <Columns3 className="size-4" />
        <span className="sr-only">before</span>
      </TBtn>
      <TBtn
        onClick={() => editor.chain().focus().addColumnAfter().run()}
        disabled={!editor.can().addColumnAfter()}
        label="Column after"
      >
        <Columns3 className="size-4 scale-x-[-1]" />
      </TBtn>
      <TBtn
        onClick={() => editor.chain().focus().deleteColumn().run()}
        disabled={!editor.can().deleteColumn()}
        label="Delete column"
      >
        <Columns3 className="size-4 text-destructive" />
      </TBtn>
      <Divider />
      <TBtn
        onClick={() => editor.chain().focus().addRowBefore().run()}
        disabled={!editor.can().addRowBefore()}
        label="Row before"
      >
        <Rows3 className="size-4" />
      </TBtn>
      <TBtn
        onClick={() => editor.chain().focus().addRowAfter().run()}
        disabled={!editor.can().addRowAfter()}
        label="Row after"
      >
        <Rows3 className="size-4 rotate-180" />
      </TBtn>
      <TBtn
        onClick={() => editor.chain().focus().deleteRow().run()}
        disabled={!editor.can().deleteRow()}
        label="Delete row"
      >
        <Rows3 className="size-4 text-destructive" />
      </TBtn>
      <Divider />
      <TBtn
        onClick={() => editor.chain().focus().mergeOrSplit().run()}
        label="Merge or split cells"
      >
        <Merge className="size-4" />
      </TBtn>
      <TBtn
        onClick={() => editor.chain().focus().deleteTable().run()}
        label="Delete table"
      >
        <Trash2 className="size-4 text-destructive" />
      </TBtn>
    </div>
  );
}

// ─── Link popover (unchanged) ────────────────────────────────────

function LinkButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const active = editor.isActive("link");

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setUrl((editor.getAttributes("link").href as string | undefined) ?? "");
    }
    setOpen(next);
  };

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [open]);

  const apply = () => {
    const trimmed = url.trim();
    if (trimmed === "") {
      editor.chain().focus().unsetLink().run();
      setOpen(false);
      return;
    }
    try {
      const parsed = new URL(
        /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
      );
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        toast.error("Only http and https links are allowed.");
        return;
      }
      editor
        .chain()
        .focus()
        .extendMarkRange("link")
        .setLink({ href: parsed.href })
        .run();
      setOpen(false);
    } catch {
      toast.error("That doesn't look like a valid URL.");
    }
  };

  const remove = () => {
    editor.chain().focus().unsetLink().run();
    setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        aria-label={active ? "Edit link" : "Add link"}
        title={active ? "Edit link" : "Add link"}
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-md text-sm transition",
          active
            ? "bg-primary/15 text-primary"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <Link2 className="size-4" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8}>
          <Popover.Popup className="z-50 w-72 rounded-xl border border-border bg-popover p-3 shadow-lg">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Link URL
            </p>
            <input
              ref={inputRef}
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  apply();
                }
                if (e.key === "Escape") setOpen(false);
              }}
              placeholder="https://example.com"
              className="mt-2 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
            />
            <div className="mt-3 flex items-center justify-between gap-2">
              <div className="flex gap-2">
                <Button size="sm" onClick={apply}>
                  {active ? "Update" : "Add"}
                </Button>
                {active && (
                  <Button size="sm" variant="outline" onClick={remove}>
                    Remove
                  </Button>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
