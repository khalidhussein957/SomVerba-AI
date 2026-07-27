"use client";

import { Popover } from "@base-ui/react/popover";
import type { Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Code,
  Columns3,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Merge,
  Quote,
  Redo,
  Rows3,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Underline,
  Undo,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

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

export function EditorToolbar({ editor }: { editor: Editor | null }) {
  // Re-render on selection changes so `editor.isActive(...)` reflects
  // the current cursor context. Only `selectionUpdate` is needed — it
  // fires when the cursor moves and when marks change at the cursor,
  // which is exactly the axis the toolbar's active states depend on.
  // `transaction` also fires on every typed character and would cause
  // a re-render per keystroke for no active-state benefit.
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
        className="h-11 rounded-xl border border-border bg-card"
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

  const inTable = editor.isActive("table");

  return (
    // Sticky below the mobile sidebar header (h-14). On lg the sidebar
    // sits to the left rather than above, so we stick to viewport top:0.
    <div className="sticky top-14 z-10 flex flex-col gap-1 rounded-xl border border-border bg-card/95 px-2 py-1.5 backdrop-blur lg:top-0">
      <div className="flex flex-wrap items-center gap-1">
        <TBtn
          onClick={() =>
            editor.chain().focus().toggleHeading({ level: 1 }).run()
          }
          active={editor.isActive("heading", { level: 1 })}
          label="Heading 1"
        >
          <Heading1 className="size-4" />
        </TBtn>
        <TBtn
          onClick={() =>
            editor.chain().focus().toggleHeading({ level: 2 }).run()
          }
          active={editor.isActive("heading", { level: 2 })}
          label="Heading 2"
        >
          <Heading2 className="size-4" />
        </TBtn>
        <TBtn
          onClick={() =>
            editor.chain().focus().toggleHeading({ level: 3 }).run()
          }
          active={editor.isActive("heading", { level: 3 })}
          label="Heading 3"
        >
          <Heading3 className="size-4" />
        </TBtn>

        <Divider />

        <TBtn
          onClick={() => editor.chain().focus().toggleBold().run()}
          active={editor.isActive("bold")}
          label="Bold"
        >
          <Bold className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleItalic().run()}
          active={editor.isActive("italic")}
          label="Italic"
        >
          <Italic className="size-4" />
        </TBtn>
        <TBtn
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          active={editor.isActive("underline")}
          label="Underline"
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
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          active={editor.isActive("blockquote")}
          label="Quote"
        >
          <Quote className="size-4" />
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

        <Divider />

        <LinkButton editor={editor} />
        <TBtn onClick={insertTable} label="Insert table">
          <TableIcon className="size-4" />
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

      {inTable && <TableSubToolbar editor={editor} />}
    </div>
  );
}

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

/**
 * Inline link editor — replaces the old `window.prompt`. Pops open next
 * to the toolbar button, pre-fills the current link (if any), and
 * validates http(s) before applying to prevent `javascript:` URLs.
 */
function LinkButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const active = editor.isActive("link");

  const handleOpenChange = (next: boolean) => {
    if (next) {
      // Pre-fill with the existing link when reopening on a link.
      setUrl((editor.getAttributes("link").href as string | undefined) ?? "");
    }
    setOpen(next);
  };

  useEffect(() => {
    if (!open) return;
    // Focus after mount so typing lands in the URL input.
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
