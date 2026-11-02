"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Italic,
  Link2,
  List,
  ListOrdered,
  RemoveFormatting,
  Underline,
} from "lucide-react";
import { insertLinkPrompt, RBtn } from "./editor-ribbon";

/**
 * Grammarly-style compact formatting bar, pinned to the bottom of the
 * document column, with a word-count pill beside it. The default
 * editor chrome; everything else (insert, layout, references, export)
 * lives in the full ribbon (the editor's "Ribbon" toggle).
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
}: {
  editor: Editor | null;
  canEdit: boolean;
  wordCount: number;
}) {
  const ui = useUiText();

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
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
    // pointer-events-none on the full-width row so the empty space
    // around the two pills doesn't block clicks on the page below.
    <div className="pointer-events-none sticky bottom-4 z-10 grid grid-cols-[1fr_auto_1fr] items-end gap-3">
      <div className="pointer-events-auto justify-self-start rounded-xl border border-border bg-card/95 px-3 py-2 text-xs shadow-sm backdrop-blur">
        <span className="font-semibold text-foreground">
          {wordCount.toLocaleString()}
        </span>{" "}
        <span className="text-muted-foreground">{ui("words")}</span>
      </div>

      {canEdit && (
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-xl border border-border bg-card/95 p-1 shadow-sm backdrop-blur">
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
        </div>
      )}
    </div>
  );
}

function Divider() {
  return <span className="mx-0.5 h-5 w-px bg-border" />;
}
