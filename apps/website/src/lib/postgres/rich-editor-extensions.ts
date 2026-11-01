

import StarterKit from "@tiptap/starter-kit";
import { Color } from '@tiptap/extension-color';
import { FontFamily } from '@tiptap/extension-font-family';
import { Highlight } from '@tiptap/extension-highlight';
import Placeholder from '@tiptap/extension-placeholder';
import { Subscript } from '@tiptap/extension-subscript';
import { Superscript } from '@tiptap/extension-superscript';
import { Table } from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle } from '@tiptap/extension-text-style';

import {
  Bookmark,
  BookmarkCommands,
  CrossReference,
} from "../../components/editor/extensions/bookmarks";
import { PageBreak, SectionBreak } from "../../components/editor/extensions/breaks";
import { Columns } from "../../components/editor/extensions/columns";
import { Mention } from "../../components/editor/extensions/mention";

import { Claim } from "../../components/editor/extensions/claim";
import { Comment } from "../../components/editor/extensions/comment";
import { FindReplace } from "../../components/editor/extensions/find-replace";

import { ImageWithResize } from "../../components/editor/extensions/image-resize";
import {
  Footnote,
  FootnoteCommands,
  FootnoteItem,
  FootnoteList,
} from "../../components/editor/extensions/footnotes";
import { MathBlock, MathInline } from "../../components/editor/extensions/math";
import { FontSize } from "../../components/editor/extensions/font-size";
import { LineHeight } from "../../components/editor/extensions/line-height";
import { ListStyle } from "../../components/editor/extensions/list-style";
import { PageLayout } from "../../components/editor/extensions/page-layout";
import { ParagraphSpacing } from "../../components/editor/extensions/paragraph-spacing";
import { TextDecor } from "../../components/editor/extensions/text-decor";

export const richEditorExtensions = [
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
  // Inline comment mark; threads live in PostgreSQL comment tables.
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
