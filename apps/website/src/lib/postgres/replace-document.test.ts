import {expect,test} from 'vitest';
import {Step} from '@tiptap/pm/transform';
import {postgresEditorSchema as schema} from './editor-schema';
import {replaceDocument} from './replace-document';
test('collaborative restore carries page layout as well as content',()=>{
 const before=schema.node('doc',{paperSize:'A4',orientation:'portrait'},[schema.node('paragraph',null,[schema.text('Before')])]);
 const after=schema.node('doc',{paperSize:'Letter',orientation:'landscape'},[schema.node('paragraph',null,[schema.text('After')])]);
 let replay=before;for(const step of replaceDocument(before,after).steps){const applied=Step.fromJSON(schema,step.toJSON()).apply(replay);expect(applied.failed).toBeNull();replay=applied.doc!;}
 expect(replay.toJSON()).toEqual(after.toJSON());
});
test('layout-only restore emits steps and unchanged documents emit none',()=>{const before=schema.node('doc',null,[schema.node('paragraph')]);const after=schema.node('doc',{orientation:'landscape'},[schema.node('paragraph')]);expect(replaceDocument(before,after).steps.length).toBeGreaterThan(0);expect(replaceDocument(after,after).steps).toEqual([]);});
