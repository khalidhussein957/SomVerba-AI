import { Node, mergeAttributes } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * @mention inline atom. Persists a userId + name; renders as a pill
 * in the editor and a plain "@Name" in exports so DOCX / PDF stay
 * legible without needing a member-directory lookup.
 *
 * Triggering + navigation:
 *   Typing `@` at a word boundary fires a `somverba:mention-query`
 *   CustomEvent on the ProseMirror root with `{ query, from, to,
 *   coords }`. The picker subscribes to it, renders a member list,
 *   and calls `editor.commands.insertMention({ from, to, userId,
 *   name })` on pick — the `from/to` slot in the trigger position
 *   captured at event time so a stale cursor can't slice arbitrary
 *   text.
 *
 *   While the picker is open, the plugin also intercepts
 *   Enter/ArrowUp/ArrowDown/Escape and re-broadcasts them as
 *   `somverba:mention-key` events so the picker owns keyboard nav
 *   without racing ProseMirror.
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mention: {
      /**
       * Insert a mention at a specific range. `from`/`to` bracket
       * the trigger text (`@partial-query`) that should be
       * replaced; both should point at the same paragraph. If the
       * range is empty (from === to), the mention is inserted at
       * that position without deletion.
       */
      insertMention: (opts: {
        from: number;
        to: number;
        userId: string;
        name: string;
      }) => ReturnType;
    };
  }
}

const mentionTriggerKey = new PluginKey<{ active: boolean }>("mentionTrigger");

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
      email: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-email") ?? "",
        renderHTML: (attrs: { email: string }) => ({
          "data-email": attrs.email,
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
      const email = String(node.attrs.email ?? "");
      dom.setAttribute("data-name", name);
      dom.setAttribute("data-user-id", userId);
      if (email) dom.setAttribute("data-email", email);
      dom.textContent = `@${name}`;
      // Hover title includes email when available so team members
      // can disambiguate two people with the same first name at a
      // glance.
      dom.title = email ? `${name} (${email})` : name;
      return { dom };
    };
  },

  addCommands() {
    return {
      insertMention:
        ({ from, to, userId, name }) =>
        ({ chain, editor }) => {
          if (!userId || !name) return false;
          // Decide whether to append a trailing space. If the
          // insertion is at end-of-block (or the next char is
          // already whitespace), the extra space becomes stray
          // trailing whitespace in exports — skip it.
          const nextChar =
            to < editor.state.doc.content.size
              ? editor.state.doc.textBetween(to, to + 1, "\0", "\0")
              : "";
          const atBlockEnd = nextChar === "" || nextChar === "\0";
          const followsWithSpace = /\s/.test(nextChar);
          const insertions: Array<
            | { type: string; attrs?: Record<string, unknown> }
            | { type: "text"; text: string }
          > = [
            {
              type: this.name,
              attrs: { userId, name, email: "" },
            },
          ];
          if (!atBlockEnd && !followsWithSpace) {
            insertions.push({ type: "text", text: " " });
          }
          return chain()
            .focus()
            .deleteRange({ from, to })
            .insertContentAt(from, insertions)
            .run();
        },
    };
  },

  /**
   * Watch for `@…` typed at a word boundary and fire DOM events so
   * the picker component can render + navigate a floating list. All
   * position info the picker needs to commit a mention (`from`/`to`
   * of the trigger, viewport coords for placement) rides on the
   * event — no `editor.state.selection` reads at commit time.
   */
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: mentionTriggerKey,
        state: {
          init: () => ({ active: false }),
          apply(tr, prev) {
            const meta = tr.getMeta(mentionTriggerKey) as
              | { active: boolean }
              | undefined;
            return meta ?? prev;
          },
        },
        props: {
          handleTextInput(view, from, _to, text) {
            const state = view.state;
            const $pos = state.doc.resolve(from);
            // textBetween replaces atoms with "\0"; keep the marker
            // so we can bail below when an atom sits between the
            // trigger and the cursor.
            const before =
              $pos.parent.textBetween(0, $pos.parentOffset, "\0", "\0") +
              text;
            const atIdx = before.lastIndexOf("@");
            if (atIdx < 0) return false;
            const preceded = before[atIdx - 1] ?? "";
            const trigger = atIdx === 0 || !/\w/.test(preceded);
            if (!trigger) return false;
            const query = before.slice(atIdx + 1);
            if (query.length > 32 || /\s/.test(query)) return false;
            // Atom in the way (image / math / another mention) —
            // don't fire, the "@" is on the wrong side of a leaf.
            if (query.includes("\0")) return false;
            const cursorPos = from + text.length;
            const triggerFrom = cursorPos - (query.length + 1);
            const coords = view.coordsAtPos(cursorPos);
            view.dispatch(
              view.state.tr.setMeta(mentionTriggerKey, { active: true }),
            );
            view.dom.dispatchEvent(
              new CustomEvent("somverba:mention-query", {
                bubbles: true,
                detail: {
                  query,
                  from: triggerFrom,
                  to: cursorPos,
                  coords: { x: coords.left, y: coords.bottom },
                },
              }),
            );
            return false;
          },
          handleKeyDown(view, event) {
            const pluginState = mentionTriggerKey.getState(view.state);
            const pickerActive = pluginState?.active ?? false;

            // While the picker is active, forward navigation keys
            // so the picker can select without ProseMirror inserting
            // newlines or moving the caret.
            if (pickerActive) {
              if (
                event.key === "Enter" ||
                event.key === "ArrowDown" ||
                event.key === "ArrowUp" ||
                event.key === "Tab"
              ) {
                event.preventDefault();
                view.dom.dispatchEvent(
                  new CustomEvent("somverba:mention-key", {
                    bubbles: true,
                    detail: { key: event.key },
                  }),
                );
                return true;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                view.dispatch(
                  view.state.tr.setMeta(mentionTriggerKey, { active: false }),
                );
                view.dom.dispatchEvent(new CustomEvent("somverba:mention-close"));
                return true;
              }
            }

            if (event.key === "Backspace") {
              const state = view.state;
              // Backspace on a range deletes the whole range, not
              // one char — predicting from `from - 1` would produce
              // stale text. Close the picker and let PM handle the
              // deletion normally.
              if (!state.selection.empty) {
                if (pickerActive) {
                  view.dispatch(
                    view.state.tr.setMeta(mentionTriggerKey, {
                      active: false,
                    }),
                  );
                  view.dom.dispatchEvent(
                    new CustomEvent("somverba:mention-close"),
                  );
                }
                return false;
              }
              const $pos = state.doc.resolve(state.selection.from);
              const before = $pos.parent.textBetween(
                0,
                $pos.parentOffset,
                "\0",
                "\0",
              );
              const nextBefore = before.slice(0, -1);
              const atIdx = nextBefore.lastIndexOf("@");
              if (atIdx < 0) {
                if (pickerActive) {
                  view.dispatch(
                    view.state.tr.setMeta(mentionTriggerKey, {
                      active: false,
                    }),
                  );
                  view.dom.dispatchEvent(
                    new CustomEvent("somverba:mention-close"),
                  );
                }
                return false;
              }
              const preceded = nextBefore[atIdx - 1] ?? "";
              const trigger = atIdx === 0 || !/\w/.test(preceded);
              if (!trigger) return false;
              const query = nextBefore.slice(atIdx + 1);
              if (/\s/.test(query) || query.includes("\0")) return false;
              const cursorPos = state.selection.from - 1;
              const triggerFrom = cursorPos - (query.length + 1);
              const coords = view.coordsAtPos(cursorPos);
              view.dispatch(
                view.state.tr.setMeta(mentionTriggerKey, { active: true }),
              );
              view.dom.dispatchEvent(
                new CustomEvent("somverba:mention-query", {
                  bubbles: true,
                  detail: {
                    query,
                    from: triggerFrom,
                    to: cursorPos,
                    coords: { x: coords.left, y: coords.bottom },
                  },
                }),
              );
              return false;
            }

            // Any other key closes an open picker if the caret
            // leaves the trigger region entirely (space, punctuation).
            if (
              pickerActive &&
              (event.key === " " ||
                event.key === "," ||
                event.key === ";")
            ) {
              view.dispatch(
                view.state.tr.setMeta(mentionTriggerKey, { active: false }),
              );
              view.dom.dispatchEvent(new CustomEvent("somverba:mention-close"));
              // Don't preventDefault — the space still goes into the doc.
            }
            return false;
          },
        },
      }),
    ];
  },
});
