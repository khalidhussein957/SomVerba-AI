import type { Editor, JSONContent } from "@tiptap/core";
import { sendableSteps } from "prosemirror-collab";

/** A restore is saved only after collaborative sync confirms its replacement. */
export async function restoreEditorContent(editor: Editor, content: JSONContent) {
  editor.commands.setContent(content, { emitUpdate: true, errorOnInvalidContent: true });
  if (!sendableSteps(editor.state)) return;
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      editor.off("transaction", check);
      editor.off("destroy", destroyed);
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (!sendableSteps(editor.state)) finish();
    };
    const destroyed = () => finish(new Error("Editor closed before restore was synced."));
    const timer = setTimeout(
      () => finish(new Error("Restore is still syncing. Keep this document open and check the save status.")),
      15_000,
    );
    editor.on("transaction", check);
    editor.on("destroy", destroyed);
    check();
  });
}
