import { Mark, mergeAttributes } from "@tiptap/core";

/**
 * Claim mark: tags a span of text as a claim, pairing it with a
 * `claims` row via `claimId` (same pattern as the comment mark).
 * Evidence and support status live on the server.
 */
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    claim: {
      setClaim: (claimId: string) => ReturnType;
      unsetClaim: (claimId: string) => ReturnType;
    };
  }
}

export const Claim = Mark.create({
  name: "claim",
  inclusive: false,
  excludes: "",

  addAttributes() {
    return {
      claimId: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-claim-id") ?? "",
        renderHTML: (attrs: { claimId: string }) => ({
          "data-claim-id": attrs.claimId,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-claim-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "sv-claim" }), 0];
  },

  addCommands() {
    return {
      setClaim:
        (claimId) =>
        ({ commands }) =>
          !!claimId && commands.setMark(this.name, { claimId }),
      // Walks the whole doc so it works wherever the caret is.
      unsetClaim:
        (claimId) =>
        ({ tr, state, dispatch }) => {
          if (dispatch) {
            state.doc.descendants((node, pos) => {
              for (const mark of node.marks) {
                if (mark.type.name === "claim" && mark.attrs.claimId === claimId) {
                  tr.removeMark(pos, pos + node.nodeSize, mark);
                }
              }
            });
            dispatch(tr);
          }
          return true;
        },
    };
  },
});
