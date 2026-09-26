import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { getVersion, sendableSteps } from "prosemirror-collab";

/**
 * Companion to the prosemirror-sync extension (only added alongside
 * it, so the collab plugin is always there):
 * - reports whether local steps are still unconfirmed (`onUnsynced`),
 * - broadcasts the local selection + the synced version it refers to
 *   (`onCursor`, throttled),
 * - draws other people's carets and selections, fed by dispatching
 *   `tr.setMeta(collabCursorsKey, cursors)`.
 *
 * A remote cursor is drawn only when it refers to our confirmed
 * version (then mapped through our unconfirmed steps); otherwise it's
 * hidden until the next update brings a matching one.
 */

export type RemoteCursor = {
  userId: string;
  name: string;
  anchor: number;
  head: number;
  version: number;
};

type Options = {
  onUnsynced: (pending: boolean) => void;
  onCursor: (cursor: { anchor: number; head: number; version: number }) => void;
};

export const collabCursorsKey = new PluginKey<RemoteCursor[]>("collabCursors");

const THROTTLE_MS = 200;

/** Stable hue per user. */
function hue(userId: string) {
  let h = 0;
  for (const c of userId) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function decorations(state: EditorState, cursors: RemoteCursor[]) {
  const version = getVersion(state);
  const steps = sendableSteps(state)?.steps ?? [];
  const size = state.doc.content.size;
  const map = (pos: number) =>
    Math.max(0, Math.min(size, steps.reduce((p, s) => s.getMap().map(p), pos)));
  const decos: Decoration[] = [];
  for (const c of cursors) {
    if (c.version !== version) continue;
    const h = hue(c.userId);
    const anchor = map(c.anchor);
    const head = map(c.head);
    if (anchor !== head) {
      decos.push(
        Decoration.inline(Math.min(anchor, head), Math.max(anchor, head), {
          style: `background-color: hsl(${h} 70% 50% / 0.2)`,
        }),
      );
    }
    decos.push(
      Decoration.widget(
        head,
        () => {
          const caret = document.createElement("span");
          caret.style.cssText = `position:relative;margin:0 -1px;border-left:2px solid hsl(${h} 70% 45%);pointer-events:none`;
          const label = document.createElement("span");
          label.textContent = c.name;
          label.style.cssText = `position:absolute;bottom:100%;left:-2px;white-space:nowrap;font-size:11px;line-height:1.2;padding:0 4px;border-radius:3px;color:#fff;background:hsl(${h} 70% 45%);user-select:none`;
          caret.append(label);
          return caret;
        },
        { key: `${c.userId}:${c.name}`, side: -1 },
      ),
    );
  }
  return DecorationSet.create(state.doc, decos);
}

export const CollabCursors = Extension.create<
  Options,
  { sent: string; timer?: ReturnType<typeof setTimeout> }
>({
  name: "collabCursors",

  addOptions() {
    return { onUnsynced: () => {}, onCursor: () => {} };
  },

  addStorage() {
    return { sent: "" };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<RemoteCursor[]>({
        key: collabCursorsKey,
        state: {
          init: () => [],
          apply: (tr, prev) => tr.getMeta(collabCursorsKey) ?? prev,
        },
        props: {
          decorations: (state) =>
            decorations(state, collabCursorsKey.getState(state) ?? []),
        },
      }),
    ];
  },

  onTransaction() {
    const { state } = this.editor;
    this.options.onUnsynced(sendableSteps(state) !== null);
    // Trailing throttle: send the latest selection at most every
    // THROTTLE_MS, and only once it (or the version) changed. Nothing
    // is sent until the user first focuses the editor.
    if (this.storage.timer || (!this.storage.sent && !this.editor.isFocused)) return;
    this.storage.timer = setTimeout(() => {
      this.storage.timer = undefined;
      if (this.editor.isDestroyed) return;
      const { anchor, head } = this.editor.state.selection;
      const cursor = { anchor, head, version: getVersion(this.editor.state) };
      const key = JSON.stringify(cursor);
      if (key === this.storage.sent) return;
      this.storage.sent = key;
      this.options.onCursor(cursor);
    }, THROTTLE_MS);
  },

  onDestroy() {
    clearTimeout(this.storage.timer);
  },
});
