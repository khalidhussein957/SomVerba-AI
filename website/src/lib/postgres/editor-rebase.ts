import type { EditorState, Transaction } from "@tiptap/pm/state";
import { receiveTransaction, sendableSteps } from "prosemirror-collab";
import type { Step } from "@tiptap/pm/transform";
import { validateEditorTables } from './table-validation';

/** Inspect the rebase before dispatch: acknowledged edits are safe to remove,
 * but edits dropped by a remote replacement must remain recoverable. */
export function rebasePreservingPending(state:EditorState, steps:readonly Step[], clientIds:readonly (string|number)[]):Transaction|null {
  const pending=sendableSteps(state);
  const transaction=receiveTransaction(state,steps,clientIds);
  try{validateEditorTables(transaction.doc);}catch{return null;}
  if (!pending) return transaction;
  let acknowledged=0;
  while (acknowledged<clientIds.length && clientIds[acknowledged]===pending.clientID) acknowledged++;
  const remaining=sendableSteps(state.apply(transaction))?.steps.length ?? 0;
  return remaining < pending.steps.length-acknowledged ? null : transaction;
}
