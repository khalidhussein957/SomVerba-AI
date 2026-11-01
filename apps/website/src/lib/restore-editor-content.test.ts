// @vitest-environment node
import {Editor,Node} from '@tiptap/core';
import {Transform} from '@tiptap/pm/transform';
import {collab,sendableSteps,receiveTransaction} from 'prosemirror-collab';
import {expect,test,vi} from 'vitest';
import {restoreEditorContent} from './restore-editor-content';
const extensions = [
  Node.create({ name: "doc", topNode: true, content: "paragraph+" }),
  Node.create({ name: "paragraph", content: "text*", group: "block" }),
  Node.create({ name: "text", group: "inline" }),
];
const content = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

test('restore waits for acknowledged collaborative steps and can be replayed on another editor',async()=>{
 const original=content('Newer draft'),restored=content('Saved version');
 const editor=new Editor({element:null,extensions,content:original});editor.registerPlugin(collab({version:1,clientID:'restore-test'}));
 try{
  const completion=restoreEditorContent(editor,restored);const pending=sendableSteps(editor.state)!;expect(pending.steps.length).toBeGreaterThan(0);
  const server=new Transform(editor.schema.nodeFromJSON(original));for(const step of pending.steps)server.step(step);expect(server.doc.toJSON()).toEqual(restored);
  editor.view.dispatch(receiveTransaction(editor.state,pending.steps,pending.steps.map(()=>pending.clientID)));await completion;expect(sendableSteps(editor.state)).toBeNull();
 }finally{editor.destroy();}
});
test("restore does not report success when sync never confirms the replacement", async () => {
  vi.useFakeTimers();
  const editor = new Editor({ element: null, extensions, content: content("Before") });
  editor.registerPlugin(collab({ version: 1 }));
  try {
    const result = restoreEditorContent(editor, content("Restored"));
    const rejection = expect(result).rejects.toThrow(/still syncing/);
    await vi.advanceTimersByTimeAsync(15_000);
    await rejection;
  } finally {
    editor.destroy();
    vi.useRealTimers();
  }
});
