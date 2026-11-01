import {expect,test} from 'vitest';
import {EditorState} from '@tiptap/pm/state';
import {postgresEditorSchema as s} from './editor-schema';
import {richEditorFixture} from './rich-editor-fixture';
import {validateEditorTables,validatePastedTables} from './table-validation';
import {Fragment,Slice} from '@tiptap/pm/model';
import {readEditorRecovery} from './editor-recovery';

function table(attrs:Record<string,unknown>) {
  return s.node('doc',null,[s.node('table',null,[s.node('tableRow',null,[s.node('tableCell',attrs,[s.node('paragraph')])])])]);
}
test.each([{colspan:10000000},{colspan:0},{colspan:-1},{colspan:1.5},{colspan:'2'},
  {rowspan:2},{rowspan:0},{colwidth:[-1]},{colwidth:['2']},{colwidth:[10001]}, {colwidth:[1,2]}])('rejects unsafe table attributes %j',attrs=>{
  const doc=table(attrs);expect(()=>validateEditorTables(doc)).toThrow('Invalid or oversized table');
  const base=s.node('doc',null,[s.node('paragraph')]);
  const steps=EditorState.create({schema:s,doc:base}).tr.replaceWith(0,base.content.size,doc.content).steps.map(step=>step.toJSON());
  expect(readEditorRecovery(JSON.stringify({clientId:crypto.randomUUID(),version:0,content:base.toJSON(),steps}))).toBeNull();
  expect(readEditorRecovery(JSON.stringify({clientId:crypto.randomUUID(),version:0,content:doc.toJSON(),steps:[]}))).toBeNull();
});

const grid=(rows:number,columns:number)=>s.node('table',null,Array.from({length:rows},()=>s.node('tableRow',null,[s.node('tableCell',{colspan:columns},[s.node('paragraph')])])));
const doc=(...tables:ReturnType<typeof grid>[])=>s.node('doc',null,tables);
const clip=(value:ReturnType<typeof grid>)=>new Slice(Fragment.from(value),0,0);
test('exact row, column, slot and column-width limits are accepted',()=>{
  for(const value of [grid(200,50),grid(100,100)]){
    expect(()=>validateEditorTables(doc(value))).not.toThrow();expect(()=>validatePastedTables(clip(value))).not.toThrow();
  }
  expect(()=>validateEditorTables(table({colwidth:[10000]}))).not.toThrow();
  expect(()=>validatePastedTables(clip(table({colwidth:[10000]}).firstChild!))).not.toThrow();
  const span=s.node('table',null,[s.node('tableRow',null,[s.node('tableCell',{rowspan:200},[s.node('paragraph')])]),...Array.from({length:199},()=>s.node('tableRow'))]);
  expect(()=>validateEditorTables(doc(span))).not.toThrow();expect(()=>validatePastedTables(clip(span))).not.toThrow();
});
test('one beyond each size limit and rectangular padding overflow are rejected',()=>{
  for(const value of [doc(grid(201,1)),doc(grid(1,101)),doc(grid(200,50),grid(1,1)),table({colwidth:[10001]})]){
    expect(()=>validateEditorTables(value)).toThrow();
    expect(()=>validatePastedTables(new Slice(value.content,0,0))).toThrow();
  }
  const ragged=s.node('table',null,[grid(1,100).firstChild!,...Array.from({length:199},()=>grid(1,1).firstChild!)]);
  expect(()=>validatePastedTables(clip(ragged))).toThrow();
});
test('merged tables and partial cell clips are accepted, overlapping row spans rejected',()=>{
  expect(()=>validatePastedTables(new Slice(richEditorFixture().content,0,0))).not.toThrow();
  const cell=s.node('tableCell',{rowspan:2,colspan:2,colwidth:[100,100]},[s.node('paragraph')]);
  expect(()=>validatePastedTables(new Slice(Fragment.from(cell),1,1))).not.toThrow();
  const overlap=s.node('table',null,[s.node('tableRow',null,[s.node('tableCell',null,[s.node('paragraph')]),s.node('tableCell',{rowspan:2},[s.node('paragraph')])]),s.node('tableRow',null,[s.node('tableCell',{colspan:2},[s.node('paragraph')])])]);
  expect(()=>validateEditorTables(doc(overlap))).toThrow();
});
test('valid spans and zero width hints survive; holes and aggregate expansion are rejected',()=>{
  expect(()=>validateEditorTables(richEditorFixture())).not.toThrow();
  expect(()=>validateEditorTables(table({colwidth:[0]}))).not.toThrow();
  const cell=()=>s.node('tableCell',null,[s.node('paragraph')]);
  const ragged=s.node('doc',null,[s.node('table',null,[s.node('tableRow',null,[cell(),cell()]),s.node('tableRow',null,[cell()])])]);
  expect(()=>validateEditorTables(ragged)).toThrow();
  const wide=()=>s.node('table',null,Array.from({length:51},()=>s.node('tableRow',null,[s.node('tableCell',{colspan:100},[s.node('paragraph')])])));
  expect(()=>validateEditorTables(s.node('doc',null,[wide(),wide()]))).toThrow();
  const tall=s.node('doc',null,[s.node('table',null,Array.from({length:201},()=>s.node('tableRow',null,[cell()])))]);
  expect(()=>validateEditorTables(tall)).toThrow();
});
