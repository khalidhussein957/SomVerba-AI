"use client";


import {useUiText} from "@/i18n/use-ui-text";
import type {ReactNode} from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Italic,
  Link2,
  List,
  ListOrdered,
  RemoveFormatting,
  Underline,
  Undo,
  Redo,
} from "lucide-react";
import { insertLinkPrompt, RBtn } from "./editor-ribbon";

/**
 * Compact formatting bar above the writing surface, with an inline word count. The default
 * editor chrome; everything else (insert, layout, references, export)
 * is available from the File and Tools menus.
 */

type Chain = ReturnType<Editor["chain"]>;
const TEXT_STYLES = [
  { value: "p", label: "Normal", apply: (c: Chain) => c.setParagraph() },
  { value: "1", label: "Heading 1", apply: (c: Chain) => c.setHeading({ level: 1 }) },
  { value: "2", label: "Heading 2", apply: (c: Chain) => c.setHeading({ level: 2 }) },
  { value: "3", label: "Heading 3", apply: (c: Chain) => c.setHeading({ level: 3 }) },
];

export function CompactToolbar({
  editor,
  canEdit,
  wordCount,
  actions,
}: {
  editor: Editor | null;
  canEdit: boolean;
  wordCount: number;
  actions?: ReactNode;
}) {
  const ui = useUiText();

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      canUndo: e?.can().undo() ?? false,
      canRedo: e?.can().redo() ?? false,
      bold: e?.isActive("bold") ?? false,
      italic: e?.isActive("italic") ?? false,
      underline: e?.isActive("underline") ?? false,
      bullet: e?.isActive("bulletList") ?? false,
      ordered: e?.isActive("orderedList") ?? false,
      link: e?.isActive("link") ?? false,
      style:
        ([1, 2, 3] as const).find((level) => e?.isActive("heading", { level }))
          ?.toString() ?? "p",
    }),
  });
  if (!editor || !state) return null;
  const chain = () => editor.chain().focus();

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
      <div className="order-2 px-2 text-xs tabular-nums">
        <span className="font-semibold text-foreground">
          {wordCount.toLocaleString()}
        </span>{" "}
        <span className="text-muted-foreground">{ui("words")}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {actions}
        {canEdit && <>
          <Divider />
          <RBtn label={ui("Undo")} disabled={!state.canUndo} onClick={() => chain().undo().run()}><Undo className="size-4" /></RBtn>
          <RBtn label={ui("Redo")} disabled={!state.canRedo} onClick={() => chain().redo().run()}><Redo className="size-4" /></RBtn>
          <select
            aria-label={ui("Text style")}
            value={state.style}
            onChange={(e) =>
              TEXT_STYLES.find((s) => s.value === e.target.value)
                ?.apply(chain())
                .run()
            }
            className="h-8 rounded-md bg-transparent px-2 text-xs font-medium text-foreground hover:bg-muted"
          >
            {TEXT_STYLES.map((s) => (
              <option key={s.value} value={s.value}>
                {ui(s.label)}
              </option>
            ))}
          </select>
          <Divider />
          <RBtn label={ui("Bold")} active={state.bold} onClick={() => chain().toggleBold().run()}>
            <Bold className="size-4" />
          </RBtn>
          <RBtn label={ui("Italic")} active={state.italic} onClick={() => chain().toggleItalic().run()}>
            <Italic className="size-4" />
          </RBtn>
          <RBtn
            label={ui("Underline")}
            active={state.underline}
            onClick={() => chain().toggleUnderline().run()}
          >
            <Underline className="size-4" />
          </RBtn>
          <Divider />
          <RBtn
            label={ui("Bulleted list")}
            active={state.bullet}
            onClick={() => chain().toggleBulletList().run()}
          >
            <List className="size-4" />
          </RBtn>
          <RBtn
            label={ui("Numbered list")}
            active={state.ordered}
            onClick={() => chain().toggleOrderedList().run()}
          >
            <ListOrdered className="size-4" />
          </RBtn>
          <Divider />
          <RBtn label={ui("Link")} active={state.link} onClick={() => insertLinkPrompt(editor)}>
            <Link2 className="size-4" />
          </RBtn>
          <RBtn
            label={ui("Clear formatting")}
            onClick={() => chain().unsetAllMarks().clearNodes().run()}
          >
            <RemoveFormatting className="size-4" />
          </RBtn>
        </>}
      </div>
    </div>
  );
}

function Divider() {
  return <span className="mx-0.5 h-5 w-px bg-border" />;
}
