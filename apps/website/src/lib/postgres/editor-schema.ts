import { Extension, getSchema } from "@tiptap/core";
import { Plugin } from '@tiptap/pm/state';
import { validateEditorTables, validatePastedTables } from './table-validation';
import { richEditorExtensions } from './rich-editor-extensions';

// The migration workspace uses this schema on both sides of the step protocol.
// Existing rich documents are not imported until all their extensions are mapped.
export const postgresEditorExtensions = [...richEditorExtensions,
  Extension.create({name:'boundedTables',priority:1000,addProseMirrorPlugins:()=>[new Plugin({props:{
    // Consume unsafe paste before prosemirror-tables expands or fills its cells.
    handlePaste:(_view,_event,slice)=>{try{validatePastedTables(slice);return false;}catch{return true;}},
  },filterTransaction:tr=>{
    if(!tr.docChanged)return true;
    try{validateEditorTables(tr.doc);return true;}catch{return false;}
  }})]}),
];
export const postgresEditorSchema = getSchema(postgresEditorExtensions);
