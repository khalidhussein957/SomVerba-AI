import type {Editor} from "@tiptap/react";
import type {Transaction} from "@tiptap/pm/state";
import {promptAction} from "@/lib/app-dialogs";

/** Keep the original selection attached to its text while collaborators edit. */
export async function promptEditor(editor: Editor, message: string, defaultValue?: string, options?: {multiline?: boolean}) {
  if (editor.isDestroyed || !editor.isEditable) return null;
  let bookmark = editor.state.selection.getBookmark();
  const mapSelection = ({transaction}: {transaction: Transaction}) => {
    bookmark = bookmark.map(transaction.mapping);
  };
  editor.on("transaction", mapSelection);
  try {
    const value = await promptAction(message, defaultValue, options);
    if (value === null || editor.isDestroyed || !editor.isEditable) return null;
    editor.view.dispatch(editor.state.tr.setSelection(bookmark.resolve(editor.state.doc)));
    return value;
  } finally {
    editor.off("transaction", mapSelection);
  }
}
