import { Mark, mergeAttributes } from "@tiptap/core";

/**
 * Inline comment mark. Carries a `threadId` string that pairs the
 * decorated range with a `commentThreads` row on the server. The
 * mark is the anchor — thread bodies live in Convex — so multiple
 * ranges can point at the same thread (e.g. after copy/paste).
 *
 * Adding + removing a mark:
 *   editor.commands.setComment(threadId)
 *   editor.commands.unsetComment(threadId)  — only clears matches
 *
 * The right-sidebar Comments tab reads all threads for the doc
 * and renders them; clicking a thread selects its range via
 * `focusComment(threadId)` (implemented in the tab, not here).
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    comment: {
      setComment: (threadId: string) => ReturnType;
      unsetComment: (threadId?: string) => ReturnType;
    };
  }
}

export const Comment = Mark.create({
  name: "comment",
  inclusive: false,
  excludes: "",

  addAttributes() {
    return {
      threadId: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-thread-id") ?? "",
        renderHTML: (attrs: { threadId: string }) => ({
          "data-thread-id": attrs.threadId,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-comment]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-comment": "true",
        class: "sv-comment-anchor",
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setComment:
        (threadId: string) =>
        ({ commands }) => {
          if (!threadId) return false;
          return commands.setMark(this.name, { threadId });
        },
      unsetComment:
        (threadId?: string) =>
        ({ tr, state, dispatch }) => {
          if (!dispatch) return true;
          // If a specific threadId is provided, only strip marks that
          // match — otherwise remove every comment mark in the
          // selection.
          state.doc.nodesBetween(
            state.selection.from,
            state.selection.to,
            (node, pos) => {
              const marks = node.marks.filter(
                (m) => m.type.name === "comment",
              );
              for (const mark of marks) {
                if (!threadId || mark.attrs.threadId === threadId) {
                  tr.removeMark(
                    pos,
                    pos + node.nodeSize,
                    mark,
                  );
                }
              }
              return true;
            },
          );
          dispatch(tr);
          return true;
        },
    };
  },
});
