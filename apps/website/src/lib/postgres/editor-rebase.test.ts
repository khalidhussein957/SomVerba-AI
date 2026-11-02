import {expect,test} from "vitest";
import {EditorState} from "@tiptap/pm/state";
import {Transform} from "@tiptap/pm/transform";
import {collab,sendableSteps} from "prosemirror-collab";
import {postgresEditorSchema as schema} from "./editor-schema";
import {rebasePreservingPending} from "./editor-rebase";

function setup() {
  const doc=schema.node("doc",null,[schema.node("paragraph",null,schema.text("Original text"))]);
  return EditorState.create({schema,doc,plugins:[collab({version:0,clientID:"local"})]});
}
test("a remote replacement cannot discard a pending insertion or mutate its state",()=>{
  const base=setup();
  const local=base.apply(base.tr.insertText("UNSAVED ",4));
  const remote=new Transform(base.doc).replaceWith(0,base.doc.content.size,base.doc.content);
  expect(rebasePreservingPending(local,remote.steps,["remote"])).toBeNull();
  expect(local.doc.textContent).toContain("UNSAVED");
  expect(sendableSteps(local)?.steps).toHaveLength(1);
});
test("acknowledgements clear only the edits the server saved",()=>{
  const base=setup();
  const local=base.apply(base.tr.insertText("Saved ",1));
  const pending=sendableSteps(local)!;
  const transaction=rebasePreservingPending(local,pending.steps,["local"]);
  expect(transaction).not.toBeNull();
  expect(sendableSteps(local.apply(transaction!))).toBeNull();
});
test("a partial acknowledgement followed by a destructive restore preserves remaining edits",()=>{
  const base=setup();
  const first=base.tr.insertText("Saved ",1);
  const saved=base.apply(first);
  const local=saved.apply(saved.tr.insertText("UNSAVED ",10));
  const restore=new Transform(saved.doc).replaceWith(0,saved.doc.content.size,base.doc.content);
  expect(rebasePreservingPending(local,[...first.steps,...restore.steps],["local","remote"])).toBeNull();
  expect(sendableSteps(local)?.steps).toHaveLength(2);
});
test("non-destructive concurrent edits rebase normally",()=>{
  const base=setup();
  const local=base.apply(base.tr.insertText("Local ",1));
  const remote=base.tr.insertText(" remote",base.doc.content.size-1);
  const transaction=rebasePreservingPending(local,remote.steps,["remote"]);
  expect(transaction).not.toBeNull();
  const merged=local.apply(transaction!);
  expect(merged.doc.textContent).toBe("Local Original text remote");
  expect(sendableSteps(merged)?.steps).toHaveLength(1);
});
test("a partial acknowledgement and safe remote edit keep the remaining local step",()=>{
  const base=setup();
  const first=base.tr.insertText("Saved ",1);
  const saved=base.apply(first);
  const local=saved.apply(saved.tr.insertText("Pending ",1));
  const remote=new Transform(saved.doc).insert(saved.doc.content.size-1,schema.text(" remote"));
  const transaction=rebasePreservingPending(local,[...first.steps,...remote.steps],["local","remote"]);
  expect(transaction).not.toBeNull();
  const merged=local.apply(transaction!);
  expect(sendableSteps(merged)?.steps).toHaveLength(1);
  expect(merged.doc.textContent).toBe("Pending Saved Original text remote");
});

test('deleting a row with unsaved cell text preserves the original editor for recovery',()=>{
  const row=(text:string)=>schema.node('tableRow',null,[schema.node('tableCell',null,[schema.node('paragraph',null,schema.text(text))])]);
  const first=row('First'),second=row('Second');
  const doc=schema.node('doc',null,[schema.node('table',null,[first,second])]);
  const base=EditorState.create({schema,doc,plugins:[collab({version:0,clientID:'local'})]});
  // table starts at 0, first row at 1, cell at 2, paragraph at 3.
  const local=base.apply(base.tr.insertText('UNSAVED ',4));
  const deletion=base.tr.delete(1,1+first.nodeSize);
  expect(rebasePreservingPending(local,deletion.steps,['remote'])).toBeNull();
  expect(local.doc.textContent).toBe('UNSAVED FirstSecond');
  expect(sendableSteps(local)?.steps).toHaveLength(1);
});

test('concurrent row insertion and cell editing rebase without losing either change',()=>{
  const row=(text:string)=>schema.node('tableRow',null,[schema.node('tableCell',null,[schema.node('paragraph',null,schema.text(text))])]);
  const doc=schema.node('doc',null,[schema.node('table',null,[row('Original')])]);
  const base=EditorState.create({schema,doc,plugins:[collab({version:0,clientID:'local'})]});
  const local=base.apply(base.tr.insertText('Local ',4));
  const remote=base.tr.insert(doc.firstChild!.nodeSize-1,row('Remote row'));
  const transaction=rebasePreservingPending(local,remote.steps,['remote']);
  expect(transaction).not.toBeNull();
  const merged=local.apply(transaction!);
  expect(merged.doc.textContent).toBe('Local OriginalRemote row');
  expect(merged.doc.firstChild?.childCount).toBe(2);
  expect(sendableSteps(merged)?.steps).toHaveLength(1);
});
