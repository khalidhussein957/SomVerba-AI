"use client";

import type { Editor } from "@tiptap/react";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * Word-style menu bar (File / Edit / Insert / Format / View). Each
 * menu exposes editor commands via the shared shadcn DropdownMenu.
 * Kept intentionally lean — most authoring surfaces live in the
 * toolbar below (fonts, sizes, marks). The menu bar is the escape
 * hatch for file-level actions (import/export/print) + power-user
 * shortcuts that don't warrant a permanent button.
 */

type Props = {
  editor: Editor | null;
  documentTitle: string;
  canEdit: boolean;
  onExport: (format: "html" | "markdown" | "text") => void;
  onPrint: () => void;
  onFindReplace: () => void;
  onToggleFocus: () => void;
  onToggleOutline: () => void;
  onOpenHistory: () => void;
  onDelete: () => void;
};

export function EditorMenuBar(props: Props) {
  const { editor, canEdit, onExport, onPrint, onFindReplace,
    onToggleFocus, onToggleOutline, onOpenHistory, onDelete } = props;

  if (!editor) {
    return <div className="h-9" aria-hidden />;
  }

  return (
    <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border bg-card/95 px-2 py-1 text-xs">
      <FileMenu
        onExport={onExport}
        onPrint={onPrint}
        onOpenHistory={onOpenHistory}
        onDelete={onDelete}
        canEdit={canEdit}
      />
      <EditMenu editor={editor} onFindReplace={onFindReplace} />
      <InsertMenu editor={editor} canEdit={canEdit} />
      <FormatMenu editor={editor} canEdit={canEdit} />
      <ViewMenu
        onToggleFocus={onToggleFocus}
        onToggleOutline={onToggleOutline}
      />
    </div>
  );
}

// ─── Individual menus ─────────────────────────────────────────────

function FileMenu({
  onExport,
  onPrint,
  onOpenHistory,
  onDelete,
  canEdit,
}: {
  onExport: (format: "html" | "markdown" | "text") => void;
  onPrint: () => void;
  onOpenHistory: () => void;
  onDelete: () => void;
  canEdit: boolean;
}) {
  return (
    <MenuButton label="File">
      <DropdownMenuItem onSelect={() => onExport("markdown")}>
        Export as Markdown
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onExport("html")}>
        Export as HTML
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onExport("text")}>
        Export as plain text
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={() => toast.info("DOCX export is coming in the next release.")}
      >
        Export as DOCX
        <DropdownMenuShortcut>Soon</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => toast.info("PDF export is coming in the next release.")}
      >
        Export as PDF
        <DropdownMenuShortcut>Soon</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onPrint}>
        Print
        <DropdownMenuShortcut>Ctrl+P</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onOpenHistory}>
        Version history
      </DropdownMenuItem>
      {canEdit && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            Delete document
          </DropdownMenuItem>
        </>
      )}
    </MenuButton>
  );
}

function EditMenu({
  editor,
  onFindReplace,
}: {
  editor: Editor;
  onFindReplace: () => void;
}) {
  return (
    <MenuButton label="Edit">
      <DropdownMenuItem
        onSelect={() => editor.chain().focus().undo().run()}
        disabled={!editor.can().undo()}
      >
        Undo
        <DropdownMenuShortcut>Ctrl+Z</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => editor.chain().focus().redo().run()}
        disabled={!editor.can().redo()}
      >
        Redo
        <DropdownMenuShortcut>Ctrl+Shift+Z</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={() => {
          editor.chain().focus().selectAll().run();
        }}
      >
        Select all
        <DropdownMenuShortcut>Ctrl+A</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onFindReplace}>
        Find & replace
        <DropdownMenuShortcut>Ctrl+F</DropdownMenuShortcut>
      </DropdownMenuItem>
    </MenuButton>
  );
}

function InsertMenu({ editor, canEdit }: { editor: Editor; canEdit: boolean }) {
  const insert = (fn: () => void) => () => {
    if (!canEdit) {
      toast.error("You have read-only access to this document.");
      return;
    }
    fn();
  };
  return (
    <MenuButton label="Insert">
      <DropdownMenuItem
        onSelect={insert(() =>
          editor
            .chain()
            .focus()
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .run(),
        )}
      >
        Table
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={insert(() =>
          editor.chain().focus().setHorizontalRule().run(),
        )}
      >
        Horizontal rule
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={insert(() =>
          editor.chain().focus().toggleCodeBlock().run(),
        )}
      >
        Code block
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={insert(() =>
          editor.chain().focus().toggleBlockquote().run(),
        )}
      >
        Quote
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={insert(() =>
          editor.chain().focus().toggleTaskList().run(),
        )}
      >
        Checklist
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={() =>
          toast.info("Image insertion is coming with file uploads.")
        }
      >
        Image
        <DropdownMenuShortcut>Soon</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => toast.info("Equations arrive in the next release.")}
      >
        Equation
        <DropdownMenuShortcut>Soon</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() =>
          toast.info("Citation insertion connects via the References tab.")
        }
      >
        Citation
        <DropdownMenuShortcut>Refs</DropdownMenuShortcut>
      </DropdownMenuItem>
    </MenuButton>
  );
}

function FormatMenu({ editor, canEdit }: { editor: Editor; canEdit: boolean }) {
  const run = (fn: () => void) => () => {
    if (!canEdit) return;
    fn();
  };
  return (
    <MenuButton label="Format">
      <DropdownMenuItem onSelect={run(() => editor.chain().focus().toggleBold().run())}>
        Bold
        <DropdownMenuShortcut>Ctrl+B</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={run(() => editor.chain().focus().toggleItalic().run())}>
        Italic
        <DropdownMenuShortcut>Ctrl+I</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={run(() => editor.chain().focus().toggleUnderline().run())}
      >
        Underline
        <DropdownMenuShortcut>Ctrl+U</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={run(() =>
          editor.chain().focus().clearNodes().unsetAllMarks().run(),
        )}
      >
        Clear formatting
        <DropdownMenuShortcut>Ctrl+\</DropdownMenuShortcut>
      </DropdownMenuItem>
    </MenuButton>
  );
}

function ViewMenu({
  onToggleFocus,
  onToggleOutline,
}: {
  onToggleFocus: () => void;
  onToggleOutline: () => void;
}) {
  return (
    <MenuButton label="View">
      <DropdownMenuItem onSelect={onToggleFocus}>
        Toggle focus mode
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onToggleOutline}>
        Toggle right panel
      </DropdownMenuItem>
    </MenuButton>
  );
}

// ─── Shared menu trigger ──────────────────────────────────────────

function MenuButton({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 data-[state=open]:bg-muted data-[state=open]:text-foreground",
        )}
      >
        {label}
        <ChevronDown className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} className="min-w-52">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
