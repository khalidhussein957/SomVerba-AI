// @vitest-environment jsdom
import {expect,test,vi} from 'vitest';
import {Editor} from '@tiptap/core';
import {postgresEditorExtensions} from './editor-schema';
import {tableEditingKey} from '@tiptap/pm/tables';

test('the editor filters an oversized local table before rendering it',()=>{
  const editor=new Editor({extensions:postgresEditorExtensions,content:{type:'doc',content:[{type:'paragraph'}]}});
  try {
    const before=editor.getJSON();
    editor.commands.setContent({type:'doc',content:[{type:'table',content:[{type:'tableRow',content:[{type:'tableCell',attrs:{colspan:10000000},content:[{type:'paragraph'}]}]}]}]});
    expect(editor.getJSON()).toEqual(before);
    expect(editor.view.dom.querySelector('table')).toBeNull();
    editor.commands.insertTable({rows:2,cols:2,withHeaderRow:true});
    expect(editor.view.dom.querySelectorAll('tr')).toHaveLength(2);
  }finally{editor.destroy();}
});

test('real paste is consumed before table normalization and keeps a cell selection intact',()=>{
  const editor=new Editor({extensions:postgresEditorExtensions,content:{type:'doc',content:[{type:'paragraph'}]}});
  try {
    editor.commands.insertTable({rows:2,cols:2,withHeaderRow:false});
    editor.commands.setCellSelection({anchorCell:2,headCell:2});
    const before=editor.getJSON();
    const tablePlugin=editor.state.plugins.find(plugin=>plugin.spec.key===tableEditingKey)!;
    expect(tablePlugin).toBeDefined();
    const paste=vi.spyOn(tablePlugin.props,'handlePaste');
    editor.view.pasteHTML('<table><tr><td colspan="10000000">Bad</td></tr><tr><td>Small</td></tr></table>',new Event('paste') as ClipboardEvent);
    expect(paste).not.toHaveBeenCalled();expect(editor.getJSON()).toEqual(before);
    editor.view.pasteHTML('<table><tr><td rowspan="10000000">Bad</td></tr></table>',new Event('paste') as ClipboardEvent);
    expect(paste).not.toHaveBeenCalled();expect(editor.getJSON()).toEqual(before);
    paste.mockRestore();
  }finally{editor.destroy();}
});
