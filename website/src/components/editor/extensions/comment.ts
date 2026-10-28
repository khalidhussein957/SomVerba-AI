import { Mark, mergeAttributes } from "@tiptap/core";

/**
 * Inline comment mark. Carries a `threadId` string that pairs the
 * decorated range with a `commentThreads` row on the server. The
 * mark is the anchor — thread bodies live in PostgreSQL — so multiple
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
          // When a specific threadId is passed we walk the WHOLE doc
          // so a rollback still finds the mark after the user has
          // moved the caret (the previous implementation only scanned
          // the current selection, which meant an errored server
          // create left a phantom mark behind). Without a threadId
          // we behave the old way and clear every comment mark
          // inside the current selection.
          if (threadId) {
            state.doc.descendants((node, pos) => {
              if (!node.isText) return true;
              for (const mark of node.marks) {
                if (
                  mark.type.name === "comment" &&
                  mark.attrs.threadId === threadId
                ) {
                  tr.removeMark(pos, pos + node.nodeSize, mark);
                }
              }
              return true;
            });
          } else {
            state.doc.nodesBetween(
              state.selection.from,
              state.selection.to,
              (node, pos) => {
                if (!node.isText) return true;
                for (const mark of node.marks) {
                  if (mark.type.name === "comment") {
                    tr.removeMark(pos, pos + node.nodeSize, mark);
                  }
                }
                return true;
              },
            );
          }
          dispatch(tr);
          return true;
        },
    };
  },
});
