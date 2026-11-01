import type { Editor } from "@tiptap/core";

/**
 * Listen for our extensions' DOM events on the editor's ProseMirror
 * node. `editor.view.dom` throws while the view isn't mounted (a new
 * or rebuilt editor before EditorContent mounts it, or React's dev
 * double mount), so this attaches on every mount and detaches on
 * unmount. Returns the cleanup for a useEffect.
 */
export function onEditorDom(
  editor: Editor,
  handlers: Record<string, (ev: Event) => void>,
): () => void {
  let root: HTMLElement | null = null;
  const detach = () => {
    for (const [name, fn] of Object.entries(handlers)) {
      root?.removeEventListener(name, fn);
    }
    root = null;
  };
  const attach = () => {
    detach();
    root = editor.view.dom;
    for (const [name, fn] of Object.entries(handlers)) {
      root.addEventListener(name, fn);
    }
  };
  try {
    attach();
  } catch {
    // Not mounted yet: the mount event attaches.
  }
  editor.on("mount", attach);
  editor.on("unmount", detach);
  return () => {
    editor.off("mount", attach);
    editor.off("unmount", detach);
    detach();
  };
}
