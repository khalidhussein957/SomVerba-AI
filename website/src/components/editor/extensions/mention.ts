import { Node, mergeAttributes } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * @mention inline atom. Persists a userId + name; renders as a pill
 * in the editor and a plain "@Name" in exports so DOCX / PDF stay
 * legible without needing a member-directory lookup.
 *
 * Triggering:
 *   Typing `@` at a word boundary fires a `somverba:mention-query`
 *   CustomEvent on the ProseMirror root with `{ query, coords }`.
 *   `MentionPicker` (in document-editor.tsx sibling) subscribes to
 *   that event, renders the member list, and calls
 *   `editor.commands.insertMention({ userId, name })` on pick.
 *
 * The extension deliberately doesn't bundle the picker UI — the
 * mention list is workspace-scoped and the ribbon layer already
 * owns Convex queries. Keeping the picker in DocumentEditor keeps
 * this file dependency-free.
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mention: {
      insertMention: (opts: { userId: string; name: string }) => ReturnType;
      // Replace the "@<partial-query>" text preceding the cursor
      // with a mention node — used by the picker's "select" flow
      // so we clean up the trigger text at the same time.
      replaceMentionQuery: (opts: {
        queryLength: number;
        userId: string;
        name: string;
      }) => ReturnType;
    };
  }
}

const mentionTriggerKey = new PluginKey("mentionTrigger");

export const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      userId: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-user-id") ?? "",
        renderHTML: (attrs: { userId: string }) => ({
          "data-user-id": attrs.userId,
        }),
      },
      name: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-name") ?? "",
        renderHTML: (attrs: { name: string }) => ({
          "data-name": attrs.name,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-mention]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-mention": "true",
        class: "sv-mention",
      }),
      `@${String(node.attrs.name ?? "")}`,
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("span");
      dom.setAttribute("data-mention", "true");
      dom.className = "sv-mention";
      const name = String(node.attrs.name ?? "");
      const userId = String(node.attrs.userId ?? "");
      dom.setAttribute("data-name", name);
      dom.setAttribute("data-user-id", userId);
      dom.textContent = `@${name}`;
      dom.title = name;
      return { dom };
    };
  },

  addCommands() {
    return {
      insertMention:
        ({ userId, name }) =>
        ({ chain }) => {
          if (!userId || !name) return false;
          return chain()
            .focus()
            .insertContent([
              { type: this.name, attrs: { userId, name } },
              { type: "text", text: " " },
            ])
            .run();
        },
      replaceMentionQuery:
        ({ queryLength, userId, name }) =>
        ({ chain, editor }) => {
          if (!userId || !name) return false;
          const to = editor.state.selection.to;
          // Include the "@" in the deletion length.
          const from = Math.max(0, to - queryLength - 1);
          return chain()
            .focus()
            .deleteRange({ from, to })
            .insertContent([
              { type: this.name, attrs: { userId, name } },
              { type: "text", text: " " },
            ])
            .run();
        },
    };
  },

  /**
   * Watch for `@…` typed at a word boundary and fire a DOM event so
   * the picker component can render a floating list. We drive this
   * with `handleTextInput` + `handleKeyDown` so the event fires on
   * every keystroke while the trigger is "live" and stops when the
   * user types a space, moves the cursor away, or escapes.
   */
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: mentionTriggerKey,
        props: {
          handleTextInput(view, from, _to, text) {
            const state = view.state;
            const $pos = state.doc.resolve(from);
            // Scan backward from the cursor to the last "@" that
            // isn't preceded by a word char (word-boundary rule).
            // Then everything from "@" to the cursor is the query.
            const before =
              $pos.parent.textBetween(0, $pos.parentOffset, "\0", "\0") + text;
            const atIdx = before.lastIndexOf("@");
            const trigger =
              atIdx >= 0 &&
              (atIdx === 0 || !/\w/.test(before[atIdx - 1] ?? ""));
            if (!trigger) return false;
            const query = before.slice(atIdx + 1);
            // Only fire while the query is short + word-like — a
            // space or punctuation kills the pop-up.
            if (query.length > 32 || /\s/.test(query)) return false;
            const coords = view.coordsAtPos(from + text.length);
            view.dom.dispatchEvent(
              new CustomEvent("somverba:mention-query", {
                bubbles: true,
                detail: {
                  query,
                  coords: { x: coords.left, y: coords.bottom },
                },
              }),
            );
            return false;
          },
          handleKeyDown(view, event) {
            // Backspace inside a live trigger also updates the query.
            if (event.key === "Backspace") {
              const state = view.state;
              const $pos = state.doc.resolve(state.selection.from);
              const before = $pos.parent.textBetween(
                0,
                $pos.parentOffset,
                "\0",
                "\0",
              );
              // We're about to delete one char; predict the new state.
              const nextBefore = before.slice(0, -1);
              const atIdx = nextBefore.lastIndexOf("@");
              if (atIdx < 0) {
                view.dom.dispatchEvent(
                  new CustomEvent("somverba:mention-close"),
                );
                return false;
              }
              const trigger =
                atIdx === 0 ||
                !/\w/.test(nextBefore[atIdx - 1] ?? "");
              if (!trigger) return false;
              const query = nextBefore.slice(atIdx + 1);
              if (/\s/.test(query)) return false;
              const coords = view.coordsAtPos(state.selection.from - 1);
              view.dom.dispatchEvent(
                new CustomEvent("somverba:mention-query", {
                  bubbles: true,
                  detail: {
                    query,
                    coords: { x: coords.left, y: coords.bottom },
                  },
                }),
              );
              return false;
            }
            if (event.key === "Escape") {
              view.dom.dispatchEvent(
                new CustomEvent("somverba:mention-close"),
              );
            }
            return false;
          },
        },
      }),
    ];
  },
});
