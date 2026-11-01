"use client";

import {useUiText} from "@/i18n/use-ui-text";
import { useEditorState, type Editor } from "@tiptap/react";

export function PostgresEditorToolbar({editor,editable}:{editor:Editor;editable:boolean}) {
  const ui = useUiText();

  const state=useEditorState({editor,selector:({editor})=>({
    bold:editor.isActive('bold'),italic:editor.isActive('italic'),underline:editor.isActive('underline'),strike:editor.isActive('strike'),
    highlight:editor.isActive('highlight'),subscript:editor.isActive('subscript'),superscript:editor.isActive('superscript'),
    bullet:editor.isActive('bulletList'),ordered:editor.isActive('orderedList'),task:editor.isActive('taskList'),quote:editor.isActive('blockquote'),
    heading:editor.isActive('heading')?String(editor.getAttributes('heading').level):'0',table:editor.isActive('table'),
  })});
  const disabled=!editable;
  const controls:[string,boolean,()=>void][]=[
    ['Bold',state.bold,()=>editor.chain().focus().toggleBold().run()],
    ['Italic',state.italic,()=>editor.chain().focus().toggleItalic().run()],
    ['Underline',state.underline,()=>editor.chain().focus().toggleUnderline().run()],
    ['Strikethrough',state.strike,()=>editor.chain().focus().toggleStrike().run()],
    ['Highlight',state.highlight,()=>editor.chain().focus().toggleHighlight({color:'#ffff00'}).run()],
    ['Subscript',state.subscript,()=>editor.chain().focus().toggleSubscript().run()],
    ['Superscript',state.superscript,()=>editor.chain().focus().toggleSuperscript().run()],
    ['Bullet list',state.bullet,()=>editor.chain().focus().toggleBulletList().run()],
    ['Numbered list',state.ordered,()=>editor.chain().focus().toggleOrderedList().run()],
    ['Task list',state.task,()=>editor.chain().focus().toggleTaskList().run()],
    ['Block quote',state.quote,()=>editor.chain().focus().toggleBlockquote().run()],
  ];
  return <div role="group" aria-label={ui("Document formatting")} className="flex flex-wrap gap-2">
    <label>{ui("Paragraph style ")}<select disabled={disabled} value={state.heading} onChange={event=>{
      const level=Number(event.target.value);if(level===0)editor.chain().focus().setParagraph().run();
      else editor.chain().focus().setHeading({level:level as 1|2|3|4|5|6}).run();
    }}><option value="0">{ui("Paragraph")}</option>{[1,2,3,4,5,6].map(level=><option key={level} value={level}>{ui("Heading ")}{level}</option>)}</select></label>
    {controls.map(([name,active,run])=><button type="button" key={name} disabled={disabled} aria-pressed={active} onMouseDown={event=>event.preventDefault()} onClick={run}>{name}</button>)}
    <button type="button" disabled={disabled || state.table} onClick={()=>editor.chain().focus().insertTable({rows:2,cols:2,withHeaderRow:true}).run()}>{ui("Insert table")}</button>
    <button type="button" disabled={disabled || !state.table} onClick={()=>editor.chain().focus().addRowAfter().run()}>{ui("Add table row")}</button>
    <button type="button" disabled={disabled || !state.table} onClick={()=>editor.chain().focus().addColumnAfter().run()}>{ui("Add table column")}</button>
    <button type="button" disabled={disabled || !state.table} onClick={()=>editor.chain().focus().deleteRow().run()}>{ui("Delete table row")}</button>
    <button type="button" disabled={disabled || !state.table} onClick={()=>editor.chain().focus().deleteColumn().run()}>{ui("Delete table column")}</button>
    <button type="button" disabled={disabled || !state.table} onClick={()=>editor.chain().focus().deleteTable().run()}>{ui("Delete table")}</button>
  </div>;
}
