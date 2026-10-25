import { postgresEditorSchema as schema } from './editor-schema';

// Shared regression content for import, version restore, and step replay.
export function richEditorFixture() {
  const paragraph=(text:string)=>schema.node('paragraph',null,text?schema.text(text):undefined);
  return schema.node('doc',null,[
    schema.node('paragraph',null,[schema.text('Highlighted',[schema.marks.highlight.create({color:'#ffff00'})]),
      schema.text('2',[schema.marks.superscript.create()]),schema.text('n',[schema.marks.subscript.create()])]),
    schema.node('taskList',null,[schema.node('taskItem',{checked:true},[paragraph('Checked task')])]),
    schema.node('table',null,[
      schema.node('tableRow',null,[schema.node('tableHeader',{colspan:2,rowspan:1,colwidth:[120,140]},[paragraph('Heading')])]),
      schema.node('tableRow',null,[schema.node('tableCell',{rowspan:2},[paragraph('Left')]),schema.node('tableCell',null,[paragraph('Right')])]),
      schema.node('tableRow',null,[schema.node('tableCell',null,[paragraph('Below')])]),
    ]),
  ]);
}
