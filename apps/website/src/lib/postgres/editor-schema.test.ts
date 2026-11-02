import { expect,test } from 'vitest';
import { EditorState } from '@tiptap/pm/state';
import { Step } from '@tiptap/pm/transform';
import { postgresEditorSchema as schema } from './editor-schema';
import { richEditorFixture } from './rich-editor-fixture';
import { correctedSteps } from './editor-retry';

test('rich editor content and structural retries preserve marks, task state and table widths',()=>{
  const rich=richEditorFixture();rich.check();
  expect(schema.nodeFromJSON(rich.toJSON()).toJSON()).toEqual(rich.toJSON());
  const base=schema.node('doc',null,[schema.node('paragraph')]);
  const tr=EditorState.create({schema,doc:base}).tr.replaceWith(0,base.content.size,rich.content);
  let replay=base;
  for(const step of correctedSteps(base,rich,tr.steps)) {
    const result=Step.fromJSON(schema,step.toJSON()).apply(replay);
    expect(result.failed).toBeNull();replay=result.doc!;
  }
  expect(replay.toJSON()).toEqual(rich.toJSON());
});
